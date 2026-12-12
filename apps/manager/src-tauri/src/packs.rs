use crate::{
    archive::safe_relative,
    catalog::bounded_body_with_limit,
    channel::{base_url, check_signature, trusted_key, Envelope, ManifestRef},
    jobs::{download, Phase},
    storage,
    transaction::{cancelled, Slot, Workspace},
};
use futures_util::{stream, StreamExt, TryStreamExt};
use reqwest::{redirect, Client, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::async_runtime;
use tempfile::NamedTempFile;
use tokio_util::sync::CancellationToken;

const CONCURRENCY: usize = 12;
const MAX_FILES: u64 = 250_000;
const MAX_MANIFEST: usize = 64 * 1024 * 1024;
const MAX_FILE: u64 = 1024 * 1024 * 1024;

#[derive(Deserialize)]
struct Entry {
    path: String,
    sha256: String,
    size: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    pack_id: String,
    rev: String,
    requires: Requirement,
    files: Vec<Entry>,
}

#[derive(Deserialize)]
struct Requirement {
    #[serde(rename = "Spoken")]
    spoken: String,
}

fn parse_manifest(
    envelope: &Envelope,
    reference: &ManifestRef,
    key: &[u8],
) -> Result<Manifest, String> {
    check_signature(envelope, key)?;
    if hex::encode(Sha256::digest(envelope.signed.as_bytes())) != reference.sha256 {
        return Err(format!(
            "The manifest for {} did not match the signed index.",
            reference.folder
        ));
    }
    let manifest: Manifest = serde_json::from_str(&envelope.signed)
        .map_err(|e| format!("Invalid voice pack manifest: {e}"))?;
    if manifest.pack_id != reference.folder
        || manifest.rev != reference.rev
        || manifest.files.len() as u64 != reference.files
        || manifest.requires.spoken.strip_prefix(">=") != Some(&reference.spoken)
    {
        return Err(format!(
            "Manifest details for {} did not match the signed index.",
            reference.folder
        ));
    }
    let mut names = HashSet::new();
    let mut bytes = 0u64;
    for file in &manifest.files {
        if !safe_relative(&file.path)
            || file.sha256.len() != 64
            || !file
                .sha256
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
            || file.size > MAX_FILE
            || !names.insert(file.path.to_lowercase())
        {
            return Err(format!(
                "The manifest for {} contains an invalid or duplicate file.",
                reference.folder
            ));
        }
        bytes = bytes.saturating_add(file.size);
    }
    for name in &names {
        if name
            .match_indices('/')
            .any(|(end, _)| names.contains(&name[..end]))
        {
            return Err(format!(
                "The manifest for {} uses a file as a directory.",
                reference.folder
            ));
        }
    }
    if bytes != reference.bytes
        || !manifest
            .files
            .iter()
            .any(|f| f.path == format!("{}.toc", reference.folder))
    {
        return Err(format!(
            "The manifest for {} is missing its TOC or has an incorrect size.",
            reference.folder
        ));
    }
    Ok(manifest)
}

async fn fetch_manifest(
    client: &Client,
    reference: &ManifestRef,
    token: &CancellationToken,
) -> Result<Manifest, String> {
    if reference.files > MAX_FILES {
        return Err(format!("{} contains too many files.", reference.folder));
    }
    let url = format!(
        "{}packs/{}/{}.json",
        base_url(),
        reference.folder,
        reference.rev
    );
    let bytes = tokio::select! {
        biased;
        _ = token.cancelled() => return Err("Cancelled.".into()),
        result = async {
            let response = client.get(url).send().await.and_then(reqwest::Response::error_for_status)
                .map_err(|e| format!("Could not fetch the voice pack manifest: {e}"))?;
            bounded_body_with_limit(response, MAX_MANIFEST).await
        } => result?,
    };
    let envelope: Envelope =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid signed voice pack manifest.")?;
    parse_manifest(&envelope, reference, &trusted_key()?)
}

fn verified_copy(
    canonical_folder: &Path,
    file: &Entry,
    target: &Path,
    token: &CancellationToken,
    buffer: &mut [u8],
) -> Result<bool, String> {
    let source = canonical_folder.join(&file.path);
    let Ok(real) = source.canonicalize() else {
        return Ok(false);
    };
    let Ok(meta) = fs::symlink_metadata(&source) else {
        return Ok(false);
    };
    if real != source || !meta.is_file() || meta.len() != file.size {
        return Ok(false);
    }
    let Ok(mut input) = File::open(source) else {
        return Ok(false);
    };
    let mut out = NamedTempFile::new_in(target.parent().unwrap()).map_err(|e| e.to_string())?;
    let mut received = 0;
    let mut hash = Sha256::new();
    loop {
        cancelled(token)?;
        let Ok(n) = input.read(buffer) else {
            return Ok(false);
        };
        if n == 0 {
            break;
        }
        received += n as u64;
        if received > file.size {
            return Ok(false);
        }
        hash.update(&buffer[..n]);
        out.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
    }
    if received != file.size || hex::encode(hash.finalize()) != file.sha256 {
        return Ok(false);
    }
    out.as_file().sync_all().map_err(|e| e.to_string())?;
    out.persist_noclobber(target).map_err(|e| e.to_string())?;
    Ok(true)
}

struct Blob {
    sha: String,
    size: u64,
    targets: Vec<PathBuf>,
}

fn plan(
    manifests: &[Manifest],
    add_ons: &Path,
    stage: &Path,
    token: &CancellationToken,
) -> Result<Vec<Blob>, String> {
    let mut missing: HashMap<String, Blob> = HashMap::new();
    let mut buffer = vec![0; 128 * 1024];
    for manifest in manifests {
        let folder = Slot::Addon(manifest.pack_id.clone()).checked_target(add_ons)?;
        let real = folder.canonicalize().ok();
        let staging = stage.join(&manifest.pack_id);
        for file in &manifest.files {
            cancelled(token)?;
            let target = staging.join(&file.path);
            fs::create_dir_all(target.parent().unwrap()).map_err(|e| e.to_string())?;
            if let Some(folder) = &real {
                if verified_copy(folder, file, &target, token, &mut buffer)? {
                    continue;
                }
            }
            let blob = missing.entry(file.sha256.clone()).or_insert_with(|| Blob {
                sha: file.sha256.clone(),
                size: file.size,
                targets: Vec::new(),
            });
            if blob.size != file.size {
                return Err(
                    "Two files in the voice pack disagree about the size of a blob.".into(),
                );
            }
            blob.targets.push(target);
        }
    }
    Ok(missing.into_values().collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileState<'a> {
    sha256: &'a str,
    size: u64,
    mtime_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PackState<'a> {
    pack_id: &'a str,
    rev: &'a str,
    files: BTreeMap<&'a str, FileState<'a>>,
}

fn record(manifest: &Manifest, folder: &Path, record: &Path) -> Result<(), String> {
    let mut files = BTreeMap::new();
    for entry in &manifest.files {
        let metadata = fs::metadata(folder.join(&entry.path)).map_err(|e| e.to_string())?;
        let modified = metadata
            .modified()
            .map_err(|e| e.to_string())?
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?;
        files.insert(
            entry.path.as_str(),
            FileState {
                sha256: &entry.sha256,
                size: entry.size,
                mtime_ms: modified.as_millis() as u64,
            },
        );
    }
    storage::write(
        record,
        &PackState {
            pack_id: &manifest.pack_id,
            rev: &manifest.rev,
            files,
        },
    )
}

pub async fn stage(
    workspace: &Workspace,
    references: &[ManifestRef],
    token: &CancellationToken,
    report: impl Fn(Phase, (u64, u64, u64)) + Sync,
) -> Result<(), String> {
    if references.is_empty() {
        return Err("No signed voice pack manifest was selected.".into());
    }
    let client = Client::builder()
        .user_agent(concat!("SpokenManagerTauri/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .redirect(redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    report(Phase::Verifying, (0, 0, 0));
    let mut manifests = Vec::with_capacity(references.len());
    let required = references
        .iter()
        .try_fold(0u64, |sum, r| sum.checked_add(r.bytes))
        .ok_or("The voice packs are too large.")?;
    if fs2::available_space(workspace.add_ons()).map_err(|e| e.to_string())? < required {
        return Err("There is not enough space to stage these voice packs.".into());
    }
    for reference in references {
        manifests.push(fetch_manifest(&client, reference, token).await?);
    }
    let staging = workspace.staged_addons();
    let path = staging.clone();
    let add_ons = workspace.add_ons().to_path_buf();
    let planning_token = token.clone();
    let (manifests, blobs) = async_runtime::spawn_blocking(move || {
        let blobs = plan(&manifests, &add_ons, &path, &planning_token)?;
        Ok::<_, String>((manifests, blobs))
    })
    .await
    .map_err(|e| e.to_string())??;

    let total = blobs.iter().map(|b| b.size).sum();
    report(Phase::Downloading, (0, total, 0));
    let received = AtomicU64::new(0);
    let start = Instant::now();
    let update = Mutex::new(start);
    stream::iter(blobs.into_iter().map(|blob| {
        let (client, staging, received, update, report) =
            (&client, &staging, &received, &update, &report);
        async move {
            let url = Url::parse(&format!("{}blobs/{}", base_url(), blob.sha))
                .map_err(|e| e.to_string())?;
            let mut previous = 0;
            let downloaded = download(
                client,
                url,
                blob.size,
                Some(&blob.sha),
                staging,
                token,
                |value| {
                    received.fetch_add(value - previous, Ordering::Relaxed);
                    previous = value;
                    let mut update = update.lock().unwrap();
                    if update.elapsed() >= Duration::from_millis(100) {
                        let done = received.load(Ordering::Relaxed);
                        report(
                            Phase::Downloading,
                            (
                                done,
                                total,
                                (done as f64 / start.elapsed().as_secs_f64().max(0.01)) as u64,
                            ),
                        );
                        *update = Instant::now();
                    }
                },
            )
            .await?;
            let (first, rest) = blob
                .targets
                .split_first()
                .ok_or("A voice file has no destination.")?;
            downloaded
                .persist_noclobber(first)
                .map_err(|e| e.to_string())?;
            for target in rest {
                cancelled(token)?;
                tokio::fs::copy(first, target)
                    .await
                    .map_err(|e| e.to_string())?;
            }
            Ok::<_, String>(())
        }
    }))
    .buffer_unordered(CONCURRENCY)
    .try_for_each(|_| async { Ok(()) })
    .await?;
    report(Phase::Extracting, (total, total, 0));

    let paths: Vec<_> = manifests
        .iter()
        .map(|m| workspace.staged(&Slot::Pack(m.pack_id.clone())))
        .collect();
    let token = token.clone();
    async_runtime::spawn_blocking(move || {
        for (manifest, target) in manifests.iter().zip(paths) {
            cancelled(&token)?;
            record(manifest, &staging.join(&manifest.pack_id), &target)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use serde_json::json;

    #[test]
    #[ignore = "performance benchmark"]
    fn benchmark_signed_pack_repair() {
        use crate::benchmark::{measure, timed};
        let root = tempfile::tempdir().unwrap();
        let base = root.path().canonicalize().unwrap();
        let key = Ed25519KeyPair::from_seed_unchecked(&[11; 32]).unwrap();
        let folder = "SpokenBossesAudio";
        let revision = "20261211T000000Z";
        let content = [42; 32 * 1024];
        let sha = hex::encode(Sha256::digest(content));
        let files: Vec<_> = (0..256)
            .map(|i| {
                let path = if i == 0 {
                    format!("{folder}.toc")
                } else {
                    format!("{i}.ogg")
                };
                fs::write(
                    base.join(&path),
                    if i % 8 == 7 { [0; 32 * 1024] } else { content },
                )
                .unwrap();
                json!({"path":path, "sha256":sha, "size":content.len()})
            })
            .collect();
        let signed = json!({
            "packId":folder, "rev":revision, "requires":{"Spoken":">=3.12.0"}, "files":files
        })
        .to_string();
        let reference = ManifestRef {
            folder: folder.into(),
            rev: revision.into(),
            sha256: hex::encode(Sha256::digest(signed.as_bytes())),
            files: files.len() as u64,
            bytes: (files.len() * content.len()) as u64,
            spoken: "3.12.0".into(),
        };
        let envelope = Envelope {
            sig: STANDARD.encode(key.sign(signed.as_bytes())),
            signed,
        };
        let token = CancellationToken::new();
        let mut buffer = [0; 64 * 1024];
        measure(
            "Verify a signed manifest and stage healthy files from an 8 MiB pack",
            || {
                let stage = tempfile::tempdir().unwrap();
                let (elapsed, reused) = timed(|| {
                    let manifest =
                        parse_manifest(&envelope, &reference, key.public_key().as_ref()).unwrap();
                    manifest
                        .files
                        .iter()
                        .filter(|entry| {
                            verified_copy(
                                &base,
                                entry,
                                &stage.path().join(&entry.path),
                                &token,
                                &mut buffer,
                            )
                            .unwrap()
                        })
                        .count()
                });
                assert_eq!(reused, 224);
                assert!(!stage.path().join("255.ogg").exists());
                assert_eq!(fs::read(stage.path().join("254.ogg")).unwrap(), content);
                elapsed
            },
        );
    }

    #[test]
    fn manifest_must_match_the_index_and_confine_each_file() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[11; 32]).unwrap();
        let validate = |entries: &[&str], hash_ok: bool| {
            let files: Vec<_> = entries
                .iter()
                .map(|path| json!({"path":path, "sha256":"b".repeat(64), "size":6}))
                .collect();
            let signed = json!({
                "packId": "SpokenBossesAudio", "rev":"20261211T000000Z",
                "requires":{"Spoken":">=3.12.0"}, "files":files
            })
            .to_string();
            let sha256 = if hash_ok {
                hex::encode(Sha256::digest(signed.as_bytes()))
            } else {
                "f".repeat(64)
            };
            let envelope = Envelope {
                sig: STANDARD.encode(key.sign(signed.as_bytes())),
                signed,
            };
            parse_manifest(
                &envelope,
                &ManifestRef {
                    folder: "SpokenBossesAudio".into(),
                    rev: "20261211T000000Z".into(),
                    sha256,
                    files: entries.len() as u64,
                    bytes: entries.len() as u64 * 6,
                    spoken: "3.12.0".into(),
                },
                key.public_key().as_ref(),
            )
            .is_ok()
        };
        assert!(validate(&["SpokenBossesAudio.toc", "sound/one.ogg"], true));
        assert!(!validate(&["SpokenBossesAudio.toc"], false));
        assert!(!validate(&["SpokenBossesAudio.toc", "../other"], true));
        assert!(!validate(
            &["SpokenBossesAudio.toc", "SPOKENBOSSESAUDIO.toc"],
            true
        ));
        assert!(!validate(
            &["SpokenBossesAudio.toc", "sound", "sound/one.ogg"],
            true
        ));
    }

    #[test]
    fn only_reuses_local_bytes_that_match_the_manifest() {
        let root = tempfile::tempdir().unwrap();
        let base = root.path().canonicalize().unwrap();
        fs::write(base.join("voice.ogg"), "voice").unwrap();
        let mut expected = Entry {
            path: "voice.ogg".into(),
            sha256: hex::encode(Sha256::digest(b"voice")),
            size: 5,
        };
        let token = CancellationToken::new();
        let mut buffer = [0; 64];
        let staged = base.join("staged");
        assert!(verified_copy(&base, &expected, &staged, &token, &mut buffer).unwrap());
        assert_eq!(fs::read_to_string(staged).unwrap(), "voice");
        expected.sha256 = "a".repeat(64);
        let bad = base.join("bad");
        assert!(!verified_copy(&base, &expected, &bad, &token, &mut buffer).unwrap());
        assert!(!bad.exists());
    }
}
