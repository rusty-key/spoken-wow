use napi::{Env, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

fn toc_version(text: &str) -> Option<&str> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    text.split(['\r', '\n', '\u{2028}', '\u{2029}'])
        .find_map(|line| {
            let (key, value) = line
                .trim_start_matches([' ', '\t'])
                .strip_prefix("##")?
                .split_once(':')?;
            key.trim_matches([' ', '\t'])
                .eq_ignore_ascii_case("version")
                .then(|| value.trim_matches([' ', '\t']))
        })
        .filter(|value| !value.is_empty())
}

#[napi]
pub fn parse_toc_version(text: String) -> Option<String> {
    toc_version(&text).map(str::to_owned)
}

fn same_path(left: &Path, right: &Path) -> bool {
    if cfg!(any(windows, target_os = "macos")) {
        left.to_string_lossy().to_lowercase() == right.to_string_lossy().to_lowercase()
    } else {
        left == right
    }
}

fn linked(path: &Path, real: Option<&Path>, parent_real: Option<&Path>) -> Option<bool> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if metadata.is_symlink() {
        return Some(true);
    }
    // A junction can resolve away from its parent even when metadata does not report a symlink.
    Some(match (real, parent_real, path.file_name()) {
        (Some(real), Some(parent), Some(name)) => !same_path(real, &parent.join(name)),
        _ => true,
    })
}

#[napi(object)]
pub struct InstalledStatus {
    pub folders: Vec<String>,
    pub linked: bool,
    pub version: Option<String>,
}

pub struct ProbeInstalled {
    add_ons: PathBuf,
    products: Vec<Vec<String>>,
}

impl Task for ProbeInstalled {
    type Output = Vec<InstalledStatus>;
    type JsValue = Vec<InstalledStatus>;

    fn compute(&mut self) -> Result<Self::Output> {
        let add_ons_real = self.add_ons.canonicalize().ok();
        let interface = self.add_ons.parent();
        let interface_real = interface.and_then(|path| path.canonicalize().ok());
        let root_linked = linked(
            &self.add_ons,
            add_ons_real.as_deref(),
            interface_real.as_deref(),
        ) == Some(true)
            || interface.is_some_and(|dir| {
                let parent_real = dir.parent().and_then(|path| path.canonicalize().ok());
                linked(dir, interface_real.as_deref(), parent_real.as_deref()) == Some(true)
            });

        let mut folders = HashMap::new();
        let mut versions = HashMap::new();
        let mut statuses = Vec::with_capacity(self.products.len());
        for product in &self.products {
            let mut installed = InstalledStatus {
                folders: Vec::new(),
                linked: false,
                version: None,
            };
            for folder in product {
                let folder_linked = *folders.entry(folder.as_str()).or_insert_with(|| {
                    let path = self.add_ons.join(folder);
                    let real = path.canonicalize().ok();
                    linked(&path, real.as_deref(), add_ons_real.as_deref())
                });
                if let Some(folder_linked) = folder_linked {
                    installed.folders.push(folder.clone());
                    installed.linked |= root_linked || folder_linked;
                }
            }
            if let Some(first) = installed.folders.first() {
                installed.version = versions
                    .entry(first.clone())
                    .or_insert_with(|| {
                        let toc = self.add_ons.join(first).join(format!("{first}.toc"));
                        let text = fs::read(toc).ok()?;
                        toc_version(&String::from_utf8_lossy(&text)).map(str::to_owned)
                    })
                    .clone();
            }
            statuses.push(installed);
        }
        Ok(statuses)
    }

    fn resolve(&mut self, _: Env, result: Self::Output) -> Result<Self::JsValue> {
        Ok(result)
    }
}

#[napi]
pub fn probe_installed(add_ons: String, products: Vec<Vec<String>>) -> AsyncTask<ProbeInstalled> {
    AsyncTask::new(ProbeInstalled {
        add_ons: add_ons.into(),
        products,
    })
}
