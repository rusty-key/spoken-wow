use crate::{
    catalog::{bounded_body, http_client, https_url},
    storage,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{DateTime, NaiveDateTime, Utc};
use regex::Regex;
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, LazyLock},
};
use tauri::{async_runtime::Mutex, State};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Authority {
    base_url: String,
    public_key: String,
}

static AUTHORITY: LazyLock<Authority> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/shared/packs-authority.json")).unwrap()
});
static FOLDER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^Spoken[A-Za-z]+(_[a-z]{2}[A-Z]{2}(_[a-z][a-z0-9-]{1,40})?)?$").unwrap()
});
static LANG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z]{2}[A-Z]{2}$").unwrap());
static TEAM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z][a-z0-9-]{1,40}$").unwrap());
static SHA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9a-f]{64}$").unwrap());
static REQUIRES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^>=\d+\.\d+\.\d+$").unwrap());

pub fn base_url() -> &'static str {
    &AUTHORITY.base_url
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Envelope {
    pub signed: String,
    pub sig: String,
}

#[derive(Deserialize, Serialize)]
struct Team {
    slug: String,
    name: String,
    official: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Section {
    Quests,
    Places,
    Readables,
    Bosses,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Side {
    Alliance,
    Horde,
    Shared,
    Gossip,
}

#[derive(Deserialize, Serialize)]
struct Language {
    name: String,
    native: String,
}

#[derive(Deserialize, Serialize)]
struct Pack {
    lang: String,
    section: Section,
    pack: Option<Side>,
    team: Option<Team>,
    #[serde(default)]
    authors: Vec<Value>,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    donation: Option<String>,
    #[serde(skip_serializing)]
    rev: String,
    #[serde(skip_serializing, rename = "manifestSha256")]
    manifest_sha256: String,
    #[serde(skip_serializing, rename = "fileCount")]
    file_count: u64,
    #[serde(skip_serializing, rename = "totalSize")]
    total_size: u64,
    #[serde(skip_serializing)]
    requires: Requires,
    #[serde(skip_serializing, default)]
    notes: Option<String>,
}

#[derive(Deserialize)]
struct Requires {
    #[serde(rename = "Spoken")]
    spoken: String,
}

#[derive(Serialize)]
pub struct Index {
    #[serde(skip_serializing)]
    generated_at: DateTime<Utc>,
    packs: BTreeMap<String, Pack>,
    languages: BTreeMap<String, Language>,
}

pub struct PackRelease {
    pub revs: Vec<String>,
    pub newest: String,
    pub released_at: String,
    pub size: u64,
    pub notes: String,
}

pub struct ManifestRef {
    pub folder: String,
    pub rev: String,
    pub sha256: String,
    pub files: u64,
    pub bytes: u64,
    pub spoken: String,
}

fn valid_name(s: &str) -> bool {
    !s.trim().is_empty() && s.chars().count() <= 200
}

fn revision(value: &str) -> Option<DateTime<Utc>> {
    if value.len() != 16 {
        return None;
    }
    NaiveDateTime::parse_from_str(value, "%Y%m%dT%H%M%SZ")
        .ok()
        .map(|d| d.and_utc())
}

impl Index {
    pub fn manifests(&self, folders: &[String]) -> Option<Vec<ManifestRef>> {
        folders
            .iter()
            .map(|folder| {
                let pack = self.packs.get(folder)?;
                Some(ManifestRef {
                    folder: folder.clone(),
                    rev: pack.rev.clone(),
                    sha256: pack.manifest_sha256.clone(),
                    files: pack.file_count,
                    bytes: pack.total_size,
                    spoken: pack.requires.spoken.strip_prefix(">=")?.into(),
                })
            })
            .collect()
    }

    pub fn release(&self, folders: &[String]) -> Option<PackRelease> {
        let packs: Vec<_> = folders
            .iter()
            .map(|f| self.packs.get(f))
            .collect::<Option<_>>()?;
        let newest = packs.iter().map(|p| p.rev.as_str()).max()?;
        let size = packs
            .iter()
            .try_fold(0u64, |sum, p| sum.checked_add(p.total_size))?;
        Some(PackRelease {
            revs: packs.iter().map(|p| p.rev.clone()).collect(),
            newest: newest.to_owned(),
            released_at: revision(newest)?.to_rfc3339(),
            size,
            notes: packs
                .iter()
                .find_map(|p| (p.rev == newest).then_some(p.notes.as_ref()).flatten())
                .cloned()
                .unwrap_or_default(),
        })
    }
}

pub(crate) fn trusted_key() -> Result<Vec<u8>, String> {
    let der = STANDARD
        .decode(&AUTHORITY.public_key)
        .map_err(|_| "Invalid voice channel public key.")?;
    // The DER prefix identifies an Ed25519 SPKI, which ring takes as the raw 32-byte key.
    let prefix = [
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
    ];
    der.strip_prefix(&prefix)
        .filter(|key| key.len() == 32)
        .map(<[u8]>::to_vec)
        .ok_or_else(|| "Invalid voice channel public key.".into())
}

pub(crate) fn check_signature(envelope: &Envelope, key: &[u8]) -> Result<(), String> {
    let signature = STANDARD
        .decode(&envelope.sig)
        .map_err(|_| "Invalid voice channel signature.")?;
    UnparsedPublicKey::new(&ED25519, key)
        .verify(envelope.signed.as_bytes(), &signature)
        .map_err(|_| "Invalid voice channel signature.".into())
}

fn verify_index(envelope: &Envelope, key: &[u8]) -> Result<Index, String> {
    check_signature(envelope, key)?;
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RawIndex {
        generated_at: DateTime<Utc>,
        packs: BTreeMap<String, Value>,
        #[serde(default)]
        languages: BTreeMap<String, Value>,
    }
    let raw: RawIndex =
        serde_json::from_str(&envelope.signed).map_err(|_| "Invalid voice channel index.")?;
    let packs = raw
        .packs
        .into_iter()
        .filter_map(|(folder, entry)| {
            if !FOLDER.is_match(&folder)
                || entry.get("team").is_none()
                || entry.get("pack").is_none()
            {
                return None;
            }
            let mut pack: Pack = serde_json::from_value(entry).ok()?;
            if !LANG.is_match(&pack.lang)
                || matches!(pack.section, Section::Quests) != pack.pack.is_some()
                || pack
                    .team
                    .as_ref()
                    .is_some_and(|t| !TEAM.is_match(&t.slug) || !valid_name(&t.name))
                || revision(&pack.rev).is_none()
                || !SHA.is_match(&pack.manifest_sha256)
                || !REQUIRES.is_match(&pack.requires.spoken)
                || pack.file_count > 9_007_199_254_740_991
                || pack.total_size > 9_007_199_254_740_991
            {
                return None;
            }
            pack.authors = pack
                .authors
                .into_iter()
                .filter(|v| v.as_str().is_some_and(valid_name))
                .take(50)
                .collect();
            pack.notes = pack
                .notes
                .filter(|s| !s.trim().is_empty() && s.chars().count() <= 5000);
            pack.icon = pack.icon.filter(|s| SHA.is_match(s));
            pack.donation = pack.donation.filter(|s| https_url(s));
            Some((folder, pack))
        })
        .collect();
    let languages = raw
        .languages
        .into_iter()
        .filter_map(|(code, value)| {
            let language: Language = serde_json::from_value(value).ok()?;
            (LANG.is_match(&code) && valid_name(&language.name) && valid_name(&language.native))
                .then_some((code, language))
        })
        .collect();
    Ok(Index {
        generated_at: raw.generated_at,
        packs,
        languages,
    })
}

pub struct Channel {
    file: PathBuf,
    current: Mutex<Option<Arc<Index>>>,
}

impl Channel {
    pub fn new(directory: PathBuf) -> Self {
        let file = directory.join("signed-voice-index.json");
        let cached: Option<Envelope> = storage::read(&file).unwrap_or_default();
        let index = cached
            .and_then(|env| verify_index(&env, &trusted_key().ok()?).ok())
            .map(Arc::new);
        Self {
            file,
            current: Mutex::new(index),
        }
    }

    pub async fn index(&self) -> Option<Arc<Index>> {
        self.current.lock().await.clone()
    }
}

#[tauri::command]
pub async fn load_channel(state: State<'_, Channel>) -> Result<Option<Arc<Index>>, String> {
    Ok(state.index().await)
}

async fn download() -> Result<(Envelope, Index), String> {
    let response = http_client()?
        .get(format!("{}index-v2.json", base_url()))
        .send()
        .await
        .map_err(|e| format!("Could not reach the voice pack channel ({e})."))?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let envelope = serde_json::from_slice(&bounded_body(response).await?)
        .map_err(|_| "Invalid voice channel envelope.")?;
    let index = verify_index(&envelope, &trusted_key()?)?;
    Ok((envelope, index))
}

#[tauri::command]
pub async fn refresh_channel(state: State<'_, Channel>) -> Result<Option<Arc<Index>>, String> {
    match download().await {
        Ok((envelope, next)) => {
            let mut index = state.current.lock().await;
            if index
                .as_ref()
                .is_none_or(|old| old.generated_at <= next.generated_at)
            {
                if let Err(error) = storage::write(&state.file, &envelope) {
                    eprintln!("{error}");
                }
                *index = Some(Arc::new(next));
            }
            Ok(index.clone())
        }
        Err(error) => {
            eprintln!("Voice pack channel: {error}");
            Ok(state.index().await)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use serde_json::json;

    #[test]
    #[ignore = "performance benchmark"]
    fn benchmark_signed_channel_index() {
        use crate::benchmark::{measure, timed};
        let key = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let packs: serde_json::Map<String, serde_json::Value> = (0..80)
            .map(|i| {
                (
                    format!("SpokenBossesAudio_enUS_team{i}"),
                    json!({
                        "lang":"enUS", "section":"bosses", "pack":null, "team":null,
                        "rev":"20261211T000000Z", "manifestSha256":"a".repeat(64),
                        "fileCount":2, "totalSize":64, "requires":{"Spoken":">=3.0.0"}
                    }),
                )
            })
            .collect();
        let signed = json!({"generatedAt":"2026-12-11T00:00:00Z", "packs":packs}).to_string();
        let envelope = Envelope {
            sig: STANDARD.encode(key.sign(signed.as_bytes())),
            signed,
        };
        let folders = [
            "SpokenBossesAudio_enUS_team0".to_string(),
            "SpokenBossesAudio_enUS_team1".to_string(),
        ];
        measure(
            "Verify an 80-pack signed index and read a two-folder release",
            || {
                let (elapsed, release) = timed(|| {
                    verify_index(&envelope, key.public_key().as_ref())
                        .unwrap()
                        .release(&folders)
                        .unwrap()
                });
                assert_eq!(release.revs, ["20261211T000000Z", "20261211T000000Z"]);
                assert_eq!(release.size, 128);
                elapsed
            },
        );
    }

    #[test]
    fn verifies_the_signed_index_and_joins_revisions_in_product_order() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let pack = |rev, side| {
            json!({
                "lang":"enUS", "section":"quests", "pack":side, "team":null, "rev":rev,
                "manifestSha256":"a".repeat(64), "fileCount":2, "totalSize":64,
                "requires":{"Spoken":">=3.0.0"}
            })
        };
        let signed = json!({
            "generatedAt":"2026-12-11T00:00:00Z",
            "packs":{
                "SpokenQuestsAudioAlliance":pack("20261211T000000Z", "alliance"),
                "SpokenQuestsAudioShared":pack("20261210T000000Z", "shared"),
                "SpokenQuestsAudioBroken":pack("invalid", "shared")
            }
        })
        .to_string();
        let mut envelope = Envelope {
            sig: STANDARD.encode(key.sign(signed.as_bytes())),
            signed,
        };
        let index = verify_index(&envelope, key.public_key().as_ref()).unwrap();
        let release = index
            .release(&[
                "SpokenQuestsAudioShared".into(),
                "SpokenQuestsAudioAlliance".into(),
            ])
            .unwrap();
        assert_eq!(release.revs, ["20261210T000000Z", "20261211T000000Z"]);
        assert_eq!(release.size, 128);
        assert_eq!(release.newest, "20261211T000000Z");
        assert!(index.release(&["SpokenQuestsAudioBroken".into()]).is_none());
        envelope.signed.push(' ');
        assert!(verify_index(&envelope, key.public_key().as_ref()).is_err());
    }
}
