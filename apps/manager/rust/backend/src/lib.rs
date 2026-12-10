use napi::{Env, Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use serde::Serialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalFile {
    size: u64,
    mtime_ms: f64,
}

fn ms(duration: std::time::Duration) -> f64 {
    duration.as_secs() as f64 * 1000.0 + f64::from(duration.subsec_nanos()) / 1_000_000.0
}

fn walk(dir: &Path) -> io::Result<Vec<(String, LocalFile)>> {
    let mut files = Vec::new();
    let mut directories = vec![(dir.to_path_buf(), String::new())];
    while let Some((path, prefix)) = directories.pop() {
        let Ok(entries) = fs::read_dir(path) else {
            continue;
        };
        for entry in entries {
            let entry = entry?;
            let name = entry.file_name();
            let name = name.to_str().ok_or(io::ErrorKind::InvalidData)?;
            let rel = if prefix.is_empty() {
                name.to_owned()
            } else {
                format!("{prefix}/{name}")
            };
            let kind = entry.file_type()?;
            if kind.is_dir() {
                directories.push((entry.path(), rel));
            } else if kind.is_file() {
                let metadata = entry.metadata()?;
                let mtime_ms = match metadata.modified()?.duration_since(UNIX_EPOCH) {
                    Ok(after) => ms(after),
                    Err(before) => -ms(before.duration()),
                };
                files.push((
                    rel,
                    LocalFile {
                        size: metadata.len(),
                        mtime_ms,
                    },
                ));
            }
        }
    }
    Ok(files)
}

pub struct ListLocal(PathBuf);

impl Task for ListLocal {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<String> {
        let files = walk(&self.0).map_err(Error::from)?;
        serde_json::to_string(&files).map_err(|err| Error::from_reason(err.to_string()))
    }

    fn resolve(&mut self, _: Env, output: String) -> Result<String> {
        Ok(output)
    }
}

#[napi]
pub fn list_local(dir: String) -> AsyncTask<ListLocal> {
    AsyncTask::new(ListLocal(dir.into()))
}
