#[cfg(windows)]
mod windows;

use crate::games::names;
use napi::{
    Env, Result, Task,
    bindgen_prelude::{AsyncTask, Buffer},
};
use napi_derive::napi;
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
    time::{Duration, Instant},
};

const WOW: &str = "World of Warcraft";
const MAX_PRODUCT_DB: u64 = 8 * 1024 * 1024;

#[napi]
pub fn parse_product_db(data: Buffer) -> Vec<String> {
    product_paths(&data)
}

fn product_paths(data: &[u8]) -> Vec<String> {
    let mut paths = Vec::new();
    let mut seen = HashSet::new();
    for windows in [true, false] {
        let mut offset = 0;
        while offset < data.len() {
            let tail = &data[offset..];
            let prefix = if windows {
                match tail {
                    [letter, b':', b'\\' | b'/', ..] if letter.is_ascii_alphabetic() => Some(3),
                    _ => None,
                }
            } else {
                [b"/Applications/".as_slice(), b"/Volumes/", b"/Users/"]
                    .into_iter()
                    .find(|prefix| tail.starts_with(prefix))
                    .map(<[u8]>::len)
            };
            if let Some(prefix) = prefix {
                let rest = &tail[prefix..][..(tail.len() - prefix).min(240 + WOW.len())];
                let printable = rest
                    .iter()
                    .position(|byte| !(b' '..=b'~').contains(byte))
                    .unwrap_or(rest.len());
                if let Some(suffix) = rest[..printable]
                    .windows(WOW.len())
                    .position(|part| part == WOW.as_bytes())
                {
                    let end = prefix + suffix + WOW.len();
                    let path = String::from_utf8_lossy(&tail[..end]).into_owned();
                    if seen.insert(path.clone()) {
                        paths.push(path);
                    }
                    offset += end;
                    continue;
                }
            }
            offset += 1;
        }
    }
    paths
}

fn battle_net_paths(file: &Path) -> Vec<String> {
    let Ok(metadata) = file.metadata() else {
        return Vec::new();
    };
    if !metadata.is_file() || metadata.len() > MAX_PRODUCT_DB {
        return Vec::new();
    }
    let mut data = Vec::new();
    if fs::File::open(file)
        .and_then(|file| file.take(MAX_PRODUCT_DB + 1).read_to_end(&mut data))
        .is_ok()
        && data.len() as u64 <= MAX_PRODUCT_DB
    {
        return product_paths(&data);
    }
    Vec::new()
}

fn linux_paths(home: &Path, wine: Option<&Path>, in_time: &impl Fn() -> bool) -> Vec<PathBuf> {
    let mut prefixes = Vec::new();
    prefixes.extend(
        wine.filter(|path| !path.as_os_str().is_empty())
            .map(Path::to_owned),
    );
    prefixes.extend([home.join(".wine"), home.join("Games").join("battlenet")]);
    for (parent, proton) in [
        ("Games", false),
        (".local/share/bottles/bottles", false),
        (
            ".var/app/com.usebottles.bottles/data/bottles/bottles",
            false,
        ),
        (".local/share/lutris", false),
        (".local/share/lutris/prefixes", false),
        (".var/app/net.lutris.Lutris/data/lutris", false),
        (".var/app/net.lutris.Lutris/data/lutris/prefixes", false),
        ("Games/Heroic/Prefixes", true),
        ("Games/Heroic/Prefixes/default", true),
        (".local/share/Steam/steamapps/compatdata", true),
        (".steam/steam/steamapps/compatdata", true),
        (
            ".var/app/com.valvesoftware.Steam/data/Steam/steamapps/compatdata",
            true,
        ),
    ] {
        if !in_time() {
            break;
        }
        let mut folder = home.to_owned();
        folder.extend(parent.split('/'));
        for name in names(&folder).unwrap_or_default() {
            if matches!(name.as_str(), "runners" | "runtime") {
                continue;
            }
            let prefix = folder.join(name);
            prefixes.push(prefix.clone());
            if proton {
                prefixes.push(prefix.join("pfx"));
            }
        }
    }
    let mut paths = Vec::new();
    let default = home.join("Games").join(WOW);
    if in_time() && default.is_dir() {
        paths.push(default);
    }
    let mut seen = HashSet::new();
    for prefix in prefixes {
        if !in_time() {
            break;
        }
        if !seen.insert(prefix.clone()) {
            continue;
        }
        for programs in ["Program Files (x86)", "Program Files"] {
            let candidate = prefix.join("drive_c").join(programs).join(WOW);
            if in_time() && candidate.is_dir() {
                paths.push(candidate);
            }
        }
    }
    paths
}

fn mac_paths(home: &Path, root: &Path, in_time: &impl Fn() -> bool) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let mut add_if_dir = |path: PathBuf| {
        if in_time() && path.is_dir() {
            paths.push(path);
        }
    };
    add_if_dir(root.join("Applications").join(WOW));
    add_if_dir(home.join("Applications").join(WOW));
    let volumes = root.join("Volumes");
    if in_time() {
        for volume in names(&volumes).unwrap_or_default() {
            let volume = volumes.join(volume);
            add_if_dir(volume.join(WOW));
            add_if_dir(volume.join("Applications").join(WOW));
        }
    }
    paths
}

fn lexical_absolute(path: &Path) -> PathBuf {
    let absolute = std::path::absolute(path).unwrap_or_else(|_| path.to_owned());
    let mut normalized = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            part => normalized.push(part),
        }
    }
    normalized
}

fn unique_paths(paths: Vec<String>, platform: &str) -> Vec<String> {
    let folds_case = matches!(platform, "win32" | "darwin");
    let key = |path: &Path| {
        let text = path.to_string_lossy();
        if folds_case {
            text.to_lowercase()
        } else {
            text.into_owned()
        }
    };
    let mut seen = HashSet::new();
    let mut real_seen = HashSet::new();
    paths
        .into_iter()
        .filter(|path| {
            let absolute = lexical_absolute(Path::new(path));
            if !seen.insert(key(&absolute)) {
                return false;
            }
            platform == "win32"
                || real_seen.insert(key(&fs::canonicalize(path).unwrap_or(absolute)))
        })
        .collect()
}

#[napi(object)]
pub struct DiscoveryOptions {
    pub platform: String,
    pub home: String,
    pub root: String,
    pub wine_prefix: Option<String>,
    pub budget_ms: f64,
    pub prefixes_only: bool,
}

pub struct DiscoverGamePaths(DiscoveryOptions);

impl Task for DiscoverGamePaths {
    type Output = Vec<String>;
    type JsValue = Vec<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        let options = &self.0;
        let start = Instant::now();
        let budget = Duration::try_from_secs_f64(options.budget_ms / 1000.0).unwrap_or_default();
        let in_time = || start.elapsed() < budget;
        let home = Path::new(&options.home);
        let root = Path::new(&options.root);
        let mut paths = Vec::new();
        let prefixes = match options.platform.as_str() {
            "win32" if options.prefixes_only => return Ok(paths),
            "win32" => {
                #[cfg(windows)]
                paths.extend(windows::registry_paths());
                #[cfg(windows)]
                if let Some(data) =
                    std::env::var_os("ProgramData").filter(|value| !value.is_empty())
                {
                    paths.extend(battle_net_paths(
                        &PathBuf::from(data)
                            .join("Battle.net")
                            .join("Agent")
                            .join("product.db"),
                    ));
                }
                paths.extend([
                    r"C:\Program Files (x86)\World of Warcraft".into(),
                    r"C:\Program Files\World of Warcraft".into(),
                ]);
                #[cfg(windows)]
                paths.extend(windows::drive_paths());
                Vec::new()
            }
            "darwin" => {
                if !options.prefixes_only {
                    let mut file = root.to_owned();
                    file.extend(["Users", "Shared", "Battle.net", "Agent", "product.db"]);
                    paths.extend(battle_net_paths(&file));
                }
                mac_paths(home, root, &in_time)
            }
            _ => linux_paths(
                home,
                options.wine_prefix.as_deref().map(Path::new),
                &in_time,
            ),
        };
        paths.extend(
            prefixes
                .into_iter()
                .map(|path| path.to_string_lossy().into_owned()),
        );
        if !options.prefixes_only {
            paths = unique_paths(paths, &options.platform);
        }
        Ok(paths)
    }

    fn resolve(&mut self, _: Env, result: Self::Output) -> Result<Self::JsValue> {
        Ok(result)
    }
}

#[napi]
pub fn discover_game_paths(options: DiscoveryOptions) -> AsyncTask<DiscoverGamePaths> {
    AsyncTask::new(DiscoverGamePaths(options))
}
