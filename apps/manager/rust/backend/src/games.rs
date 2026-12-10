use napi::{Env, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use std::{
    collections::HashMap,
    fs,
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
    Some(String::from_utf8_lossy(&fs::read(path).ok()?).into_owned())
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
    // Node's Windows access check treats a directory's read-only attribute as writable.
    path.ancestors()
        .find(|parent| fs::symlink_metadata(parent).is_ok())
        .is_some_and(Path::is_dir)
}

#[napi(object)]
pub struct GameCandidate {
    pub root: String,
    pub default_product: String,
}

#[napi(object)]
pub struct GameProbe {
    pub index: u32,
    pub add_ons_path: String,
    pub product: String,
    pub game_version: Option<String>,
    pub writable: bool,
}

pub struct ProbeGameInstalls(Vec<GameCandidate>);

impl Task for ProbeGameInstalls {
    type Output = Vec<GameProbe>;
    type JsValue = Vec<GameProbe>;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut builds = HashMap::<PathBuf, Option<String>>::new();
        let mut games = Vec::new();
        for (index, candidate) in self.0.iter().enumerate() {
            let root = Path::new(&candidate.root);
            let Some(entries) = names(root) else { continue };
            if !entries.iter().any(|entry| game_marker(entry)) {
                continue;
            }
            let product = read_text(&root.join(".flavor.info"))
                .as_deref()
                .and_then(product_code)
                .unwrap_or(&candidate.default_product)
                .to_owned();
            let parent_build = root.parent().and_then(|parent| {
                builds
                    .entry(parent.to_owned())
                    .or_insert_with(|| read_text(&parent.join(".build.info")))
                    .as_deref()
            });
            let local_build = parent_build
                .is_none()
                .then(|| read_text(&root.join(".build.info")))
                .flatten();
            let game_version = parent_build
                .or(local_build.as_deref())
                .and_then(|build| build_version(build, &product))
                .map(str::to_owned);
            let interface = root.join(real_name(&entries, "Interface"));
            let add_ons_entries = names(&interface).unwrap_or_default();
            let add_ons = interface.join(real_name(&add_ons_entries, "AddOns"));
            games.push(GameProbe {
                index: index as u32,
                add_ons_path: add_ons.to_string_lossy().into_owned(),
                product,
                game_version,
                writable: can_write(&add_ons),
            });
        }
        Ok(games)
    }

    fn resolve(&mut self, _: Env, result: Self::Output) -> Result<Self::JsValue> {
        Ok(result)
    }
}

#[napi]
pub fn probe_game_installs(candidates: Vec<GameCandidate>) -> AsyncTask<ProbeGameInstalls> {
    AsyncTask::new(ProbeGameInstalls(candidates))
}
