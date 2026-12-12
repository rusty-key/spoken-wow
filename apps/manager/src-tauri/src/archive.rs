use crate::{product::Product, transaction::cancelled};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{BufReader, Read, Write},
    path::Path,
};
use tokio_util::sync::CancellationToken;
use zip::ZipArchive;

const MAX_ENTRIES: usize = 200_000;
const MAX_UNPACKED: u64 = 6 * 1024 * 1024 * 1024;

pub fn safe_relative(path: &str) -> bool {
    path.len() <= 1024
        && path.split('/').all(|part| {
            let stem = part
                .split('.')
                .next()
                .unwrap_or_default()
                .trim_end()
                .to_ascii_uppercase();
            let reserved = matches!(
                stem.as_str(),
                "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
            ) || stem
                .strip_prefix("COM")
                .or_else(|| stem.strip_prefix("LPT"))
                .is_some_and(|s| {
                    matches!(
                        s,
                        "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                    )
                });
            !part.is_empty()
                && !part.ends_with(['.', ' '])
                && !reserved
                && !part.bytes().any(|b| b < 32 || b"\\<>:\"|?*".contains(&b))
        })
}

fn damaged(e: impl std::fmt::Display) -> String {
    format!("The ZIP could not be read: {e}")
}

pub fn extract(
    file: &Path,
    staging: &Path,
    product: &Product,
    token: &CancellationToken,
    mut progress: impl FnMut(u64, u64),
) -> Result<Vec<String>, String> {
    let file = File::open(file).map_err(damaged)?;
    let mut archive = ZipArchive::new(BufReader::new(file)).map_err(damaged)?;
    if archive.len() > MAX_ENTRIES {
        return Err("The ZIP contains too many entries.".into());
    }
    let mut total = 0u64;
    for index in 0..archive.len() {
        cancelled(token)?;
        let entry = archive.by_index_raw(index).map_err(damaged)?;
        total = total.saturating_add(entry.size());
        if total > MAX_UNPACKED {
            return Err("The ZIP is too large to unpack.".into());
        }
    }
    fs::create_dir_all(staging).map_err(|e| e.to_string())?;
    if fs2::available_space(staging).map_err(|e| e.to_string())? < total {
        return Err("There is not enough space to extract this release.".into());
    }
    let mut entries = HashSet::new();
    let mut folders = HashSet::new();
    let mut buffer = vec![0; 128 * 1024];
    let mut done = 0;
    for index in 0..archive.len() {
        cancelled(token)?;
        let mut entry = archive.by_index(index).map_err(damaged)?;
        let name = std::str::from_utf8(entry.name_raw()).map_err(damaged)?;
        let relative = name.strip_suffix('/').unwrap_or(name);
        if entry.is_symlink() || !safe_relative(relative) {
            return Err(format!("The ZIP contains an unsafe path: {name}"));
        }
        let (folder, subpath) = relative.split_once('/').unwrap_or((relative, ""));
        if folder == "__MACOSX" {
            continue;
        }
        if !product.allowed().any(|f| f == folder) || (subpath.is_empty() && !entry.is_dir()) {
            return Err(format!(
                "The ZIP contains a folder outside this product: {folder}"
            ));
        }
        folders.insert(folder.to_owned());
        if !entries.insert(relative.to_lowercase()) {
            return Err(format!("The ZIP contains a duplicate entry: {name}"));
        }
        let target = staging.join(relative);
        if entry.is_dir() {
            fs::create_dir_all(target).map_err(|e| e.to_string())?;
            continue;
        }
        fs::create_dir_all(target.parent().unwrap()).map_err(|e| e.to_string())?;
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map_err(damaged)?;
        let mut remaining = entry.size();
        loop {
            cancelled(token)?;
            let count = entry.read(&mut buffer).map_err(damaged)?;
            if count == 0 {
                break;
            }
            remaining = remaining
                .checked_sub(count as u64)
                .ok_or("The ZIP entry exceeds its reported size.")?;
            output
                .write_all(&buffer[..count])
                .map_err(|e| e.to_string())?;
            done += count as u64;
            progress(done, total);
        }
        if remaining != 0 {
            return Err("A ZIP entry ended before its reported size.".into());
        }
    }
    let exact_match = |expected: &[String]| {
        expected.len() == folders.len() && expected.iter().all(|name| folders.contains(name))
    };
    if product.spoken() {
        if !folders.contains("Spoken")
            || folders
                .iter()
                .any(|name| !staging.join(name).join(format!("{name}.toc")).is_file())
        {
            return Err("The ZIP is missing Spoken or an addon TOC.".into());
        }
    } else if folders.is_empty() || !(exact_match(&product.folders) || exact_match(&product.legacy))
    {
        return Err("The ZIP does not contain the expected voice pack folders.".into());
    }
    Ok(product
        .allowed()
        .filter(|name| folders.contains(*name))
        .cloned()
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::{write::SimpleFileOptions, ZipWriter};

    #[test]
    #[ignore = "performance benchmark"]
    fn benchmark_release_zip_install() {
        use crate::benchmark::{measure, timed};
        use crate::transaction::{Slot, Workspace};
        use spoken_game_discovery::{resolve, Source};
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("release.zip");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        zip.start_file("Spoken/Spoken.toc", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"## Version: 3.4.5\n").unwrap();
        let bytes = [42; 64 * 1024];
        for i in 0..256 {
            zip.start_file(
                format!("Spoken/sound/{i}.ogg"),
                SimpleFileOptions::default(),
            )
            .unwrap();
            zip.write_all(&bytes).unwrap();
        }
        zip.finish().unwrap();
        let product = Product::from_id("spoken".into()).unwrap();
        let token = CancellationToken::new();
        measure("Extract and commit a 16 MiB release ZIP", || {
            let install = tempfile::tempdir().unwrap();
            let root = install.path().join("_forever_");
            fs::create_dir_all(root.join("Interface/AddOns")).unwrap();
            let game = resolve(&root, Source::Manual).pop().unwrap();
            let (elapsed, ()) = timed(|| {
                let work = Workspace::open(&game).unwrap();
                let folders =
                    extract(&path, &work.staged_addons(), &product, &token, |_, _| {}).unwrap();
                work.commit(
                    folders
                        .into_iter()
                        .map(|folder| (Slot::Addon(folder), true))
                        .collect(),
                    &token,
                )
                .unwrap();
            });
            let installed = game.add_ons_path.join("Spoken");
            assert_eq!(
                fs::read(installed.join("Spoken.toc")).unwrap(),
                b"## Version: 3.4.5\n"
            );
            assert_eq!(fs::read_dir(installed.join("sound")).unwrap().count(), 256);
            assert_eq!(fs::read(installed.join("sound/255.ogg")).unwrap(), bytes);
            elapsed
        });
    }

    #[test]
    fn rejects_unsafe_paths_and_extracts_a_product() {
        for path in [
            "../Spoken",
            "/Spoken/a",
            "Spoken/COM1.txt",
            "Spoken/./a",
            "Spoken/a\\b",
            "Spoken/a.",
        ] {
            assert!(!safe_relative(path), "{path}");
        }
        let dir = tempfile::tempdir().unwrap();
        let zip_path = dir.path().join("fixture.zip");
        let stage = dir.path().join("stage");
        let product = Product::from_id("spoken".into()).unwrap();
        let make = |name: &str| {
            let mut zip = ZipWriter::new(File::create(&zip_path).unwrap());
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
            zip.write_all(b"## Version: 3.4.5\n").unwrap();
            zip.finish().unwrap();
        };
        make("Spoken/Spoken.toc");
        assert_eq!(
            extract(
                &zip_path,
                &stage,
                &product,
                &CancellationToken::new(),
                |_, _| {}
            )
            .unwrap(),
            ["Spoken"]
        );
        make("Spoken/../../outside");
        assert!(extract(
            &zip_path,
            &dir.path().join("rejected"),
            &product,
            &CancellationToken::new(),
            |_, _| {}
        )
        .is_err());
        assert!(!dir.path().join("outside").exists());
    }
}
