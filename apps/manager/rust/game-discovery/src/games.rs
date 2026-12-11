use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace()))
}

fn product_code(text: &str) -> Option<&str> {
    let mut lines = text.lines().map(trim).filter(|line| !line.is_empty());
    let first = lines.next()?;
    let product = lines.next().unwrap_or(first);
    product
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || c == b'_')
        .then_some(product)
}

fn build_version<'a>(text: &'a str, product: &str) -> Option<&'a str> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines().filter(|line| !trim(line).is_empty());
    let headers: Vec<_> = lines
        .next()?
        .split('|')
        .map(|column| trim(column.split('!').next().unwrap_or("")))
        .collect();
    let product_index = headers.iter().rposition(|&name| name == "Product")?;
    let version_index = headers.iter().rposition(|&name| name == "Version")?;
    let product = product.to_lowercase();
    let row = lines.find(|line| {
        line.split('|')
            .nth(product_index)
            .is_some_and(|value| trim(value).to_lowercase() == product)
    })?;
    row.split('|')
        .nth(version_index)
        .map(trim)
        .filter(|version| !version.is_empty())
}

fn read_text(path: &Path) -> Option<String> {
    if !path.is_file() {
        return None;
    }
    let file = fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(1024 * 1024).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

pub(super) fn names(path: &Path) -> Option<Vec<String>> {
    let mut entries = fs::read_dir(path)
        .ok()?
        .map(|entry| entry.map(|entry| entry.file_name().to_string_lossy().into_owned()))
        .collect::<std::io::Result<Vec<_>>>()
        .ok()?;
    entries.sort_unstable();
    Some(entries)
}

fn real_name<'a>(entries: &'a [String], name: &'a str) -> &'a str {
    if entries.iter().any(|entry| entry == name) {
        return name;
    }
    entries
        .iter()
        .find(|entry| entry.eq_ignore_ascii_case(name))
        .map_or(name, String::as_str)
}

fn game_marker(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(lower.as_str(), "interface" | "wtf")
        || (!lower.contains(['\r', '\n', '\u{2028}', '\u{2029}'])
            && ((lower.starts_with("wow") && lower.ends_with(".exe"))
                || (lower.starts_with("world of warcraft") && lower.ends_with(".app"))))
}

#[cfg(unix)]
fn unix_access(path: &Path, mode: libc::c_int) -> bool {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};

    let Ok(path) = CString::new(path.as_os_str().as_bytes()) else {
        return false;
    };
    // The C string remains alive and NUL-terminated for the call.
    unsafe { libc::access(path.as_ptr(), mode) == 0 }
}

#[cfg(unix)]
fn can_write(path: &Path) -> bool {
    path.ancestors()
        .find(|parent| unix_access(parent, libc::F_OK))
        .is_some_and(|parent| parent.is_dir() && unix_access(parent, libc::W_OK))
}

#[cfg(windows)]
fn can_write(path: &Path) -> bool {
    // The read-only attribute alone does not prohibit writing to a Windows directory.
    path.ancestors()
        .find(|parent| fs::symlink_metadata(parent).is_ok())
        .is_some_and(Path::is_dir)
}

use serde::Serialize;
use sha1::{Digest, Sha1};

const FLAVORS: [(&str, &str); 3] = [
    ("forever", "WoW: Forever"),
    ("classic_era", "WoW: Classic Era"),
    ("anniversary", "WoW: Anniversary"),
];

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Auto,
    Manual,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GameInstall {
    pub id: String,
    pub root: PathBuf,
    pub add_ons_path: PathBuf,
    pub flavor_folder: String,
    pub flavor: &'static str,
    pub product: String,
    pub label: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_version: Option<String>,
    pub source: Source,
    pub writable: bool,
}

fn game_id(root: &Path) -> String {
    let path = root.to_string_lossy();
    let key = if cfg!(any(windows, target_os = "macos")) {
        path.to_lowercase()
    } else {
        path.into_owned()
    };
    let digest = Sha1::digest(key.as_bytes());
    digest[..6]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn probe(
    root: PathBuf,
    flavor: &'static str,
    label: &'static str,
    source: Source,
    build: Option<&str>,
) -> Option<GameInstall> {
    root.to_str()?;
    let entries = names(&root)?;
    if !entries.iter().any(|entry| game_marker(entry)) {
        return None;
    }
    let product = read_text(&root.join(".flavor.info"))
        .as_deref()
        .and_then(product_code)
        .map(str::to_owned)
        .unwrap_or_else(|| format!("wow_{flavor}"));
    let local = build
        .is_none()
        .then(|| read_text(&root.join(".build.info")))
        .flatten();
    let game_version = build
        .or(local.as_deref())
        .and_then(|text| build_version(text, &product))
        .map(str::to_owned);
    let interface = root.join(real_name(&entries, "Interface"));
    let add_ons_path = interface.join(real_name(&names(&interface).unwrap_or_default(), "AddOns"));
    Some(GameInstall {
        id: game_id(&root),
        flavor_folder: root.file_name()?.to_str()?.to_owned(),
        root,
        flavor,
        label,
        product,
        game_version,
        source,
        writable: can_write(&add_ons_path),
        add_ons_path,
    })
}

fn named(path: &Path, name: &str) -> bool {
    path.file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case(name))
}

pub fn resolve(path: &Path, source: Source) -> Vec<GameInstall> {
    if !path.is_absolute() || !path.is_dir() {
        return Vec::new();
    }
    let mut folder = path;
    if named(folder, "AddOns")
        && folder
            .parent()
            .is_some_and(|parent| named(parent, "Interface"))
    {
        folder = folder.parent().unwrap();
    }
    if named(folder, "Interface") {
        folder = folder.parent().unwrap();
    }
    let specific = folder
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|s| s.starts_with('_') && s.ends_with('_'));
    let parent = if specific {
        folder.parent().unwrap()
    } else {
        folder
    };
    let entries = if specific {
        vec![]
    } else {
        names(parent).unwrap_or_default()
    };
    let build = std::cell::OnceCell::new();
    FLAVORS
        .into_iter()
        .filter_map(|(flavor, label)| {
            let expected = format!("_{flavor}_");
            let root = if specific {
                if !named(folder, &expected) {
                    return None;
                }
                folder.to_path_buf()
            } else {
                parent.join(
                    entries
                        .iter()
                        .find(|entry| entry.eq_ignore_ascii_case(&expected))?,
                )
            };
            let metadata = build.get_or_init(|| read_text(&parent.join(".build.info")));
            probe(root, flavor, label, source, metadata.as_deref())
        })
        .collect()
}
