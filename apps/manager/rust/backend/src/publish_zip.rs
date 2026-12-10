use napi::{Env, Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use std::{
    fs::{self, File, Metadata},
    io::{self, BufWriter, Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
};
use zip::{CompressionMethod, DateTime, ZipWriter, write::FullFileOptions};

#[napi]
pub struct PublishZip(Arc<AtomicBool>);

#[napi]
impl PublishZip {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }

    #[napi]
    pub fn cancel(&self) {
        self.0.store(true, Relaxed);
    }

    #[napi]
    pub fn create(&self, add_ons: String, folder: String, dest: String) -> AsyncTask<CreateZip> {
        AsyncTask::new(CreateZip {
            add_ons: add_ons.into(),
            folder,
            dest: dest.into(),
            cancelled: Arc::clone(&self.0),
        })
    }
}

pub struct CreateZip {
    add_ons: PathBuf,
    folder: String,
    dest: PathBuf,
    cancelled: Arc<AtomicBool>,
}

#[derive(Debug, PartialEq, Eq)]
enum ZipFailure {
    Missing,
    Read,
    Write,
    Link(String),
    Cancelled,
}

type ZipResult<T> = std::result::Result<T, ZipFailure>;

fn read_error(error: io::Error) -> ZipFailure {
    if error.kind() == io::ErrorKind::NotFound {
        ZipFailure::Missing
    } else {
        ZipFailure::Read
    }
}

fn write_error(_: impl std::fmt::Display) -> ZipFailure {
    ZipFailure::Write
}

fn permissions(metadata: &Metadata) -> u32 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode()
    }
    #[cfg(not(unix))]
    {
        if metadata.permissions().readonly() {
            0o444
        } else {
            0o666
        }
    }
}

impl CreateZip {
    fn create_archive(&self, files: Vec<(String, PathBuf)>) -> ZipResult<()> {
        self.check_cancelled()?;
        let file = File::create_new(&self.dest).map_err(write_error)?;
        let result = self.write_zip(file, files);
        if result.is_err() {
            let _ = fs::remove_file(&self.dest);
        }
        result
    }

    fn check_cancelled(&self) -> ZipResult<()> {
        if self.cancelled.load(Relaxed) {
            return Err(ZipFailure::Cancelled);
        }
        Ok(())
    }

    fn files(&self, root: &Path) -> ZipResult<Vec<(String, PathBuf)>> {
        let mut dirs = vec![(String::new(), root.to_owned())];
        let mut files = Vec::new();
        while let Some((prefix, dir)) = dirs.pop() {
            self.check_cancelled()?;
            for entry in fs::read_dir(dir).map_err(read_error)? {
                self.check_cancelled()?;
                let entry = entry.map_err(read_error)?;
                let os_name = entry.file_name();
                let name = os_name.to_str().ok_or(ZipFailure::Read)?;
                if name == ".DS_Store" {
                    continue;
                }
                let relative = if prefix.is_empty() {
                    name.to_owned()
                } else {
                    format!("{prefix}/{name}")
                };
                let kind = entry.file_type().map_err(read_error)?;
                if kind.is_symlink() {
                    return Err(ZipFailure::Link(relative));
                }
                if kind.is_dir() {
                    dirs.push((relative, entry.path()));
                } else if kind.is_file() {
                    if relative.contains('\\') {
                        return Err(ZipFailure::Read);
                    }
                    files.push((relative, entry.path()));
                }
            }
        }
        files.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        Ok(files)
    }

    fn write_zip(&self, output: File, files: Vec<(String, PathBuf)>) -> ZipResult<()> {
        let mut zip = ZipWriter::new_stream(BufWriter::with_capacity(512 * 1024, output));
        let mut buffer = vec![0; 512 * 1024];
        for (name, path) in files {
            self.check_cancelled()?;
            let metadata = fs::symlink_metadata(&path).map_err(write_error)?;
            if metadata.is_symlink() {
                return Err(ZipFailure::Link(name));
            }
            if !metadata.is_file() {
                return Err(ZipFailure::Write);
            }
            let mut input = File::open(path).map_err(write_error)?;
            let mut options = FullFileOptions::default()
                .compression_method(CompressionMethod::Stored)
                .unix_permissions(permissions(&metadata))
                .large_file(metadata.len() >= u64::from(u32::MAX));
            if let Ok(modified) = metadata.modified() {
                let time = chrono::DateTime::<chrono::Utc>::from(modified);
                // Node rounds a file's mtime to milliseconds before writing ZIP timestamps.
                let time = time
                    .checked_add_signed(chrono::Duration::microseconds(500))
                    .unwrap_or(time);
                if let Ok(dos) = DateTime::try_from(time.naive_utc()) {
                    options = options.last_modified_time(dos);
                }
                if let Ok(seconds) = u32::try_from(time.timestamp()) {
                    options = options
                        .with_extended_timestamp(Some(seconds), None, None)
                        .map_err(write_error)?;
                }
            }
            zip.start_file(format!("{}/{name}", self.folder), options)
                .map_err(write_error)?;
            loop {
                self.check_cancelled()?;
                let size = input.read(&mut buffer).map_err(write_error)?;
                if size == 0 {
                    break;
                }
                zip.write_all(&buffer[..size]).map_err(write_error)?;
            }
        }
        self.check_cancelled()?;
        zip.finish()
            .map_err(write_error)?
            .into_inner()
            .flush()
            .map_err(write_error)?;
        self.check_cancelled()
    }
    fn create_pack(&self) -> ZipResult<()> {
        self.check_cancelled()?;
        let mut parts = Path::new(&self.folder).components();
        if !matches!((parts.next(), parts.next()), (Some(Component::Normal(name)), None) if name == self.folder.as_str())
            || self.folder.contains('\\')
        {
            return Err(ZipFailure::Read);
        }
        let root = self.add_ons.join(&self.folder);
        if fs::symlink_metadata(&root)
            .map_err(read_error)?
            .is_symlink()
        {
            return Err(ZipFailure::Link(self.folder.clone()));
        }
        self.create_archive(self.files(&root)?)
    }
}

impl Task for CreateZip {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        self.create_pack().map_err(|failure| {
            let message = match failure {
                ZipFailure::Missing => "PUBLISH_ZIP_MISSING",
                ZipFailure::Read => "PUBLISH_ZIP_READ",
                ZipFailure::Write => "PUBLISH_ZIP_WRITE",
                ZipFailure::Cancelled => "PUBLISH_ZIP_CANCELLED",
                ZipFailure::Link(name) => {
                    return Error::from_reason(format!("PUBLISH_ZIP_LINK:{name}"));
                }
            };
            Error::from_reason(message)
        })
    }

    fn resolve(&mut self, _: Env, result: ()) -> Result<()> {
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn removes_partial_zip_when_a_listed_file_disappears() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("spoken-publish-{}-{unique}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let job = CreateZip {
            add_ons: dir.clone(),
            folder: "Pack".into(),
            dest: dir.join("out.zip"),
            cancelled: Arc::new(AtomicBool::new(false)),
        };
        let result = job.create_archive(vec![("missing.ogg".into(), dir.join("missing.ogg"))]);
        let exists = job.dest.exists();
        fs::remove_dir(&dir).unwrap();
        assert_eq!(result, Err(ZipFailure::Write));
        assert!(!exists);
    }
}
