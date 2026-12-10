use napi::{Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{self, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
    },
};
use zip::{
    CompressionMethod, ZipReadOptions, read::Config, result::ZipError, unstable::read::ZipIterable,
};

type Archive = ZipIterable<BufReader<File>>;

fn damaged() -> Error {
    Error::from_reason("ZIP_DAMAGED")
}

fn archive_error(_: ZipError) -> Error {
    damaged()
}

#[derive(Clone, Copy)]
#[napi(object)]
pub struct ZipLimits {
    pub entries: u32,
    pub bytes: f64,
}

#[napi(object)]
pub struct ZipSize {
    pub entries: u32,
    pub bytes: f64,
}

fn open(file: &Path, limits: ZipLimits) -> Result<Archive> {
    let reader = BufReader::new(File::open(file).map_err(|_| damaged())?);
    let archive = ZipIterable::try_new(reader, Config::default()).map_err(archive_error)?;
    if archive.len() > limits.entries as usize {
        return Err(Error::from_reason("ZIP_ENTRIES"));
    }
    Ok(archive)
}

fn count_bytes(total: &mut u64, size: u64, limits: ZipLimits) -> Result<()> {
    *total = total.saturating_add(size);
    if *total > limits.bytes as u64 {
        return Err(Error::from_reason("ZIP_SIZE"));
    }
    Ok(())
}

pub struct ScanZip(PathBuf, ZipLimits);

impl Task for ScanZip {
    type Output = ZipSize;
    type JsValue = ZipSize;

    fn compute(&mut self) -> Result<ZipSize> {
        let mut archive = open(&self.0, self.1)?;
        let entries = archive.len() as u32;
        let mut bytes = 0;
        for entry in archive.files().map_err(archive_error)? {
            count_bytes(&mut bytes, entry.map_err(archive_error)?.size(), self.1)?;
        }
        Ok(ZipSize {
            entries,
            bytes: bytes as f64,
        })
    }

    fn resolve(&mut self, _: napi::Env, result: ZipSize) -> Result<ZipSize> {
        Ok(result)
    }
}

#[napi]
pub fn scan_zip(file: String, limits: ZipLimits) -> AsyncTask<ScanZip> {
    AsyncTask::new(ScanZip(file.into(), limits))
}

#[derive(Default)]
struct Progress {
    cancelled: AtomicBool,
    bytes: AtomicU64,
}

#[napi]
pub struct ZipExtraction(Arc<Progress>);

#[napi]
impl ZipExtraction {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self(Arc::default())
    }

    #[napi]
    pub fn cancel(&self) {
        self.0.cancelled.store(true, Relaxed);
    }

    #[napi]
    pub fn bytes_done(&self) -> f64 {
        self.0.bytes.load(Relaxed) as f64
    }

    #[napi]
    pub fn extract(
        &self,
        file: String,
        dest: String,
        allowed: Vec<String>,
        limits: ZipLimits,
    ) -> AsyncTask<ExtractZip> {
        AsyncTask::new(ExtractZip {
            file: file.into(),
            dest: dest.into(),
            allowed,
            limits,
            progress: Arc::clone(&self.0),
        })
    }
}

pub struct ExtractZip {
    file: PathBuf,
    dest: PathBuf,
    allowed: Vec<String>,
    limits: ZipLimits,
    progress: Arc<Progress>,
}

fn file_target<'a>(name: &'a str, allowed: &[String]) -> Result<Option<&'a str>> {
    if name == "__MACOSX" || name.starts_with("__MACOSX/") {
        return Ok(None);
    }
    let directory = name.ends_with('/');
    let relative = name.strip_suffix('/').unwrap_or(name);
    let mut segments = relative.split('/');
    let folder = segments.next().unwrap_or_default();
    if relative.split('/').any(|part| {
        part.is_empty()
            || part.ends_with(['.', ' '])
            || part
                .bytes()
                .any(|byte| byte < 32 || b"\\<>:\"|?*".contains(&byte))
    }) {
        return Err(damaged());
    }
    if !allowed.iter().any(|item| item == folder) || (!directory && segments.next().is_none()) {
        return Err(Error::from_reason(format!("ZIP_OUTSIDE:{folder}")));
    }
    Ok((!directory).then_some(relative))
}

impl ExtractZip {
    fn check_cancelled(&self) -> Result<()> {
        if self.progress.cancelled.load(Relaxed) {
            return Err(Error::from_reason("ZIP_CANCELLED"));
        }
        Ok(())
    }
}

impl Task for ExtractZip {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        self.check_cancelled()?;
        let mut archive = open(&self.file, self.limits)?;
        // Separate handles keep central-directory reads sequential while file bodies are decoded.
        let mut bodies = BufReader::new(File::open(&self.file).map_err(|_| damaged())?);
        fs::create_dir_all(self.dest.parent().ok_or_else(damaged)?)?;
        fs::create_dir(&self.dest)?;
        let mut made_dirs = HashSet::new();
        let mut total = 0;
        let mut buffer = vec![0; 128 * 1024];
        for entry in archive.files().map_err(archive_error)? {
            self.check_cancelled()?;
            let entry = entry.map_err(archive_error)?;
            count_bytes(&mut total, entry.size(), self.limits)?;
            let name = entry.name().map_err(archive_error)?;
            if entry.is_symlink() {
                return Err(damaged());
            }
            let Some(relative) = file_target(&name, &self.allowed)? else {
                continue;
            };
            if !matches!(
                entry.compression(),
                CompressionMethod::Stored | CompressionMethod::Deflated
            ) {
                return Err(damaged());
            }
            let target = self.dest.join(relative);
            let parent = target.parent().ok_or_else(damaged)?;
            if made_dirs.insert(parent.to_owned()) {
                fs::create_dir_all(parent)?;
            }
            let size = entry.size();
            let compressed = entry.compressed_size();
            let mut input = entry
                .with_reader(&mut bodies, ZipReadOptions::default())
                .map_err(archive_error)?;
            let mut output = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(target)
                .map_err(|err| {
                    if err.kind() == io::ErrorKind::AlreadyExists {
                        damaged()
                    } else {
                        err.into()
                    }
                })?;
            let mut remaining = size;
            loop {
                self.check_cancelled()?;
                let read = input.read(&mut buffer).map_err(|_| damaged())?;
                if read == 0 {
                    break;
                }
                remaining = remaining.checked_sub(read as u64).ok_or_else(damaged)?;
                output.write_all(&buffer[..read])?;
            }
            if remaining != 0 {
                return Err(damaged());
            }
            self.progress.bytes.fetch_add(compressed, Relaxed);
        }
        Ok(())
    }

    fn resolve(&mut self, _: napi::Env, (): ()) -> Result<()> {
        Ok(())
    }
}
