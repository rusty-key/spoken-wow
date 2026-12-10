mod archive;
mod discovery;
mod download;
mod games;
mod publish_zip;
mod status;

use napi::{Env, Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    io::Read,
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

fn file_path(root: &Path, relative: &str) -> io::Result<PathBuf> {
    let mut path = root.to_path_buf();
    for component in Path::new(relative).components() {
        match component {
            std::path::Component::Normal(part) => path.push(part),
            std::path::Component::CurDir => {}
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "invalid relative path",
                ));
            }
        }
    }
    Ok(path)
}

#[derive(Deserialize)]
struct HashRequest {
    dir: PathBuf,
    paths: Vec<String>,
}

pub struct HashFiles(String);

impl Task for HashFiles {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<String> {
        let request: HashRequest =
            serde_json::from_str(&self.0).map_err(|err| Error::from_reason(err.to_string()))?;
        let mut hashes = Vec::with_capacity(request.paths.len());
        for relative in request.paths {
            let file = file_path(&request.dir, &relative).map_err(Error::from)?;
            let mut input = fs::File::open(file).map_err(Error::from)?;
            let mut digest = Sha256::new();
            let mut buffer = [0_u8; 1024 * 1024];
            loop {
                let read = input.read(&mut buffer).map_err(Error::from)?;
                if read == 0 {
                    break;
                }
                digest.update(&buffer[..read]);
            }
            hashes.push((relative, format_digest(digest.finalize())));
        }
        serde_json::to_string(&hashes).map_err(|err| Error::from_reason(err.to_string()))
    }

    fn resolve(&mut self, _: Env, output: String) -> Result<String> {
        Ok(output)
    }
}

fn format_digest(digest: impl AsRef<[u8]>) -> String {
    digest
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[napi]
pub fn hash_files(request: String) -> AsyncTask<HashFiles> {
    AsyncTask::new(HashFiles(request))
}
