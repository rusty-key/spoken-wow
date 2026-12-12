use crate::{
    catalog::{Catalog, Release, ReleaseCatalog},
    games::Folders,
    version::Version,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use spoken_game_discovery::GameInstall;
use std::{
    cmp::Ordering,
    collections::HashMap,
    fs::{self, File},
    io::{self, Read},
    path::Path,
    sync::LazyLock,
};
use tauri::{async_runtime::spawn_blocking, State};

static TOC_VERSION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?im)^[ \t]*##[ \t]*Version[ \t]*:[ \t]*([^\r\n]*?)[ \t]*\r?$").unwrap()
});

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductFolders {
    id: String,
    current: Vec<String>,
    legacy: Vec<String>,
    require_all: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum InstallState {
    NotInstalled,
    Linked,
    Unknown,
    UpToDate,
    UpdateAvailable,
    Ahead,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductStatus {
    game_id: String,
    product_id: String,
    state: InstallState,
    #[serde(skip_serializing_if = "Option::is_none")]
    installed_version: Option<String>,
    installed_folders: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    latest: Option<Release>,
}

fn same_path(left: &Path, right: &Path) -> bool {
    if cfg!(any(windows, target_os = "macos")) {
        left.to_string_lossy().to_lowercase() == right.to_string_lossy().to_lowercase()
    } else {
        left == right
    }
}

pub fn linked(path: &Path) -> Option<bool> {
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.is_symlink() {
        return Some(true);
    }
    // A Windows junction can redirect a directory without reporting itself as a symlink.
    Some(
        match (
            path.canonicalize(),
            path.parent()?.canonicalize(),
            path.file_name(),
        ) {
            (Ok(real), Ok(parent), Some(name)) => !same_path(&real, &parent.join(name)),
            _ => true,
        },
    )
}

pub fn safe_folder(name: &str) -> bool {
    name.starts_with("Spoken")
        && name.len() <= 128
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn read_local_file(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    Ok(bytes)
}

pub fn toc_version(add_ons: &Path, folder: &str) -> Option<String> {
    let bytes = read_local_file(
        &add_ons.join(folder).join(format!("{folder}.toc")),
        256 * 1024,
    )
    .ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let text = text.trim_start_matches('\u{feff}');
    let version = TOC_VERSION.captures(text)?.get(1)?.as_str();
    Version::parse(version).map(|_| version.to_owned())
}

fn pack_revision(add_ons: &Path, folder: &str) -> Option<String> {
    if !safe_folder(folder) {
        return None;
    }
    let bytes = read_local_file(
        &add_ons
            .join(".spoken-manager/packs")
            .join(format!("{folder}.json")),
        32 * 1024 * 1024,
    )
    .ok()?;
    let record: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    if record["packId"].as_str() != Some(folder) || !record["files"].is_object() {
        return None;
    }
    record["rev"].as_str().map(str::to_owned)
}

fn matches_pack_revisions(
    add_ons: &Path,
    folders: &[String],
    revs: &str,
    stored: &mut HashMap<String, Option<String>>,
) -> bool {
    let expected: Vec<_> = revs.split('+').collect();
    folders.len() == expected.len()
        && folders.iter().zip(expected).all(|(folder, rev)| {
            stored
                .entry(folder.clone())
                .or_insert_with(|| pack_revision(add_ons, folder))
                .as_deref()
                == Some(rev)
        })
}

fn statuses(
    game: &GameInstall,
    products: Vec<ProductFolders>,
    catalog: &Catalog,
    include_prereleases: bool,
) -> Vec<ProductStatus> {
    let add_ons = &game.add_ons_path;
    let root_link =
        linked(add_ons) == Some(true) || add_ons.parent().and_then(linked) == Some(true);
    let mut folders = HashMap::new();
    let mut versions = HashMap::new();
    let mut revisions = HashMap::new();
    products
        .into_iter()
        .filter_map(|product| {
            let mut installed_folders = Vec::new();
            let mut any_link = false;
            for folder in product
                .current
                .iter()
                .chain(&product.legacy)
                .filter(|f| safe_folder(f))
            {
                if let Some(is_link) = *folders
                    .entry(folder.clone())
                    .or_insert_with(|| linked(&add_ons.join(folder)))
                {
                    any_link |= root_link || is_link;
                    installed_folders.push(folder.clone());
                }
            }
            if installed_folders.is_empty() && !catalog.has_releases(&product.id) {
                return None;
            }
            let installed_version = installed_folders.first().and_then(|first| {
                versions
                    .entry(first.clone())
                    .or_insert_with(|| toc_version(add_ons, first))
                    .clone()
                    .or_else(|| {
                        let record = crate::jobs::receipt(add_ons, &product.id).ok().flatten()?;
                        record.folders.contains(first).then_some(record.version)
                    })
            });
            let latest = catalog.latest(&product.id, include_prereleases);
            let installed_current = product
                .current
                .iter()
                .filter(|f| installed_folders.contains(f))
                .count();
            let partial = product.require_all
                && installed_current > 0
                && installed_current < product.current.len();
            let state = if installed_folders.is_empty() {
                InstallState::NotInstalled
            } else if any_link {
                InstallState::Linked
            } else if partial {
                InstallState::Unknown
            } else if let Some(revs) = latest.and_then(|r| r.tag.strip_prefix("channel/")) {
                if installed_current == product.current.len()
                    && matches_pack_revisions(add_ons, &product.current, revs, &mut revisions)
                {
                    InstallState::UpToDate
                } else {
                    InstallState::UpdateAvailable
                }
            } else {
                let installed = installed_version.as_deref().and_then(Version::parse);
                let available = latest.and_then(|release| Version::parse(&release.version));
                match installed
                    .zip(available)
                    .map(|(left, right)| left.compare(&right))
                {
                    Some(Ordering::Less) => InstallState::UpdateAvailable,
                    Some(Ordering::Equal) => InstallState::UpToDate,
                    Some(Ordering::Greater) => InstallState::Ahead,
                    None => InstallState::Unknown,
                }
            };
            Some(ProductStatus {
                game_id: game.id.clone(),
                product_id: product.id,
                state,
                installed_version,
                installed_folders,
                latest: latest.cloned(),
            })
        })
        .collect()
}

#[tauri::command]
pub async fn product_statuses(
    game_id: String,
    products: Vec<ProductFolders>,
    include_prereleases: bool,
    folders: State<'_, Folders>,
    catalog: State<'_, ReleaseCatalog>,
) -> Result<Vec<ProductStatus>, String> {
    let game = folders
        .game(&game_id)
        .ok_or("That game is not in the list any more.")?;
    let catalog = catalog.current();
    spawn_blocking(move || statuses(&game, products, &catalog, include_prereleases))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use spoken_game_discovery::{resolve, Source};

    #[test]
    #[ignore = "performance benchmark"]
    fn benchmark_installed_toc_versions() {
        use crate::benchmark::{measure, timed};
        let (_dir, game) = fixture();
        let folders: Vec<_> = (0..80).map(|i| format!("SpokenVoicePack{i}")).collect();
        for folder in &folders[..40] {
            let path = game.add_ons_path.join(folder);
            fs::create_dir(&path).unwrap();
            fs::write(path.join(format!("{folder}.toc")), "## Version: 3.5.0\n").unwrap();
        }
        measure("Probe 80 TOCs with 40 installed packs", || {
            let (elapsed, versions) = timed(|| {
                folders
                    .iter()
                    .map(|folder| toc_version(&game.add_ons_path, folder))
                    .collect::<Vec<_>>()
            });
            assert!(versions[..40]
                .iter()
                .all(|version| version.as_deref() == Some("3.5.0")));
            assert!(versions[40..].iter().all(Option::is_none));
            elapsed
        });
    }

    fn fixture() -> (tempfile::TempDir, GameInstall) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("_forever_");
        fs::create_dir_all(root.join("Interface/AddOns")).unwrap();
        let game = resolve(&root, Source::Manual).pop().unwrap();
        (dir, game)
    }

    fn product(id: &str, current: &[&str], legacy: &[&str]) -> ProductFolders {
        ProductFolders {
            id: id.into(),
            current: current.iter().map(|s| (*s).into()).collect(),
            legacy: legacy.iter().map(|s| (*s).into()).collect(),
            require_all: current.len() > 1,
        }
    }

    #[test]
    fn detects_installed_versions_and_legacy_folders() {
        let (_dir, game) = fixture();
        for (folder, toc) in [
            ("Spoken", "\u{feff}## Version: 3.5.0-alpha.2\r\n"),
            ("SpokenZonesAudio", "## Version: 2.0\n"),
            ("SpokenQuestsAudio", "## Version: @project-version@\n"),
        ] {
            let path = game.add_ons_path.join(folder);
            fs::create_dir(&path).unwrap();
            fs::write(path.join(format!("{folder}.toc")), toc).unwrap();
        }
        let result = statuses(
            &game,
            vec![
                product("spoken", &["Spoken", "Spoken_Quests"], &[]),
                product("places", &["SpokenPlacesAudio"], &["SpokenZonesAudio"]),
                product("quests", &["SpokenQuestsAudio"], &[]),
                product("absent", &["SpokenBossesAudio"], &[]),
                product("invalid", &["Spoken/..", ".."], &[]),
            ],
            &Catalog::default(),
            false,
        );
        assert_eq!(result.len(), 3);
        assert_eq!(
            result[0].installed_version.as_deref(),
            Some("3.5.0-alpha.2")
        );
        assert_eq!(result[1].installed_folders, ["SpokenZonesAudio"]);
        assert_eq!(result[1].installed_version.as_deref(), Some("2.0"));
        assert_eq!(result[2].installed_version, None);
    }

    #[cfg(unix)]
    #[test]
    fn marks_links_at_the_folder_and_addons_root() {
        use std::os::unix::fs::symlink;
        let (dir, game) = fixture();
        let checkout = dir.path().join("checkout");
        fs::create_dir(&checkout).unwrap();
        let spoken = game.add_ons_path.join("Spoken");
        symlink(&checkout, &spoken).unwrap();
        let inspect = || {
            statuses(
                &game,
                vec![product("spoken", &["Spoken"], &[])],
                &Catalog::default(),
                false,
            )
        };
        assert_eq!(inspect()[0].state, InstallState::Linked);
        fs::remove_file(spoken).unwrap();
        fs::remove_dir(&game.add_ons_path).unwrap();
        fs::create_dir(checkout.join("Spoken")).unwrap();
        symlink(&checkout, &game.add_ons_path).unwrap();
        assert_eq!(inspect()[0].state, InstallState::Linked);
    }

    #[test]
    fn each_channel_pack_uses_its_own_install_record() {
        let (_dir, game) = fixture();
        let records = game.add_ons_path.join(".spoken-manager/packs");
        fs::create_dir_all(&records).unwrap();
        let folders = [
            "SpokenQuestsAudioAlliance".to_owned(),
            "SpokenQuestsAudioShared".to_owned(),
        ];
        for (folder, rev) in folders.iter().zip(["20261211T000000Z", "20261210T000000Z"]) {
            fs::write(
                records.join(format!("{folder}.json")),
                serde_json::json!({
                    "packId": folder, "rev": rev, "files": {}
                })
                .to_string(),
            )
            .unwrap();
        }
        assert!(matches_pack_revisions(
            &game.add_ons_path,
            &folders,
            "20261211T000000Z+20261210T000000Z",
            &mut HashMap::new()
        ));
        assert!(!matches_pack_revisions(
            &game.add_ons_path,
            &folders,
            "20261211T000000Z+20261211T000000Z",
            &mut HashMap::new()
        ));
    }
}
