use crate::games::Folders;
use regex::Regex;
use serde::{Deserialize, Serialize};
use spoken_game_discovery::GameInstall;
use std::{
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
pub static VERSION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^v?([0-9]+(?:\.[0-9]+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$").unwrap()
});

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductFolders {
    id: String,
    current: Vec<String>,
    legacy: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum InstallState {
    Linked,
    Unknown,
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
}

fn same_path(left: &Path, right: &Path) -> bool {
    if cfg!(any(windows, target_os = "macos")) {
        left.to_string_lossy().to_lowercase() == right.to_string_lossy().to_lowercase()
    } else {
        left == right
    }
}

fn linked(path: &Path) -> Option<bool> {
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

fn safe_folder(name: &str) -> bool {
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

fn toc_version(add_ons: &Path, folder: &str) -> Option<String> {
    let bytes = read_local_file(
        &add_ons.join(folder).join(format!("{folder}.toc")),
        256 * 1024,
    )
    .ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let text = text.trim_start_matches('\u{feff}');
    let version = TOC_VERSION.captures(text)?.get(1)?.as_str();
    VERSION.is_match(version.trim()).then(|| version.to_owned())
}

fn statuses(game: &GameInstall, products: Vec<ProductFolders>) -> Vec<ProductStatus> {
    let add_ons = &game.add_ons_path;
    let root_link =
        linked(add_ons) == Some(true) || add_ons.parent().and_then(linked) == Some(true);
    let mut folders = HashMap::new();
    let mut versions = HashMap::new();
    products
        .into_iter()
        .filter_map(|product| {
            let mut installed_folders = Vec::new();
            let mut any_link = root_link;
            for folder in product
                .current
                .into_iter()
                .chain(product.legacy)
                .filter(|f| safe_folder(f))
            {
                if let Some(is_link) = *folders
                    .entry(folder.clone())
                    .or_insert_with(|| linked(&add_ons.join(&folder)))
                {
                    any_link |= is_link;
                    installed_folders.push(folder);
                }
            }
            let first = installed_folders.first()?;
            let installed_version = versions
                .entry(first.clone())
                .or_insert_with(|| toc_version(add_ons, first))
                .clone();
            Some(ProductStatus {
                game_id: game.id.clone(),
                product_id: product.id,
                state: if any_link {
                    InstallState::Linked
                } else {
                    InstallState::Unknown
                },
                installed_version,
                installed_folders,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn product_statuses(
    game_id: String,
    products: Vec<ProductFolders>,
    folders: State<'_, Folders>,
) -> Result<Vec<ProductStatus>, String> {
    let game = folders
        .game(&game_id)
        .ok_or("That game is not in the list any more.")?;
    spawn_blocking(move || statuses(&game, products))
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
        let inspect = || statuses(&game, vec![product("spoken", &["Spoken"], &[])]);
        assert_eq!(inspect()[0].state, InstallState::Linked);
        fs::remove_file(spoken).unwrap();
        fs::remove_dir(&game.add_ons_path).unwrap();
        fs::create_dir(checkout.join("Spoken")).unwrap();
        symlink(&checkout, &game.add_ons_path).unwrap();
        assert_eq!(inspect()[0].state, InstallState::Linked);
    }
}
