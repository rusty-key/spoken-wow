use crate::format_digest;
use napi::{
    Env, Error, Result, Task,
    bindgen_prelude::{AsyncTask, Buffer},
};
use napi_derive::napi;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
};

struct DownloadPart {
    file: File,
    digest: Option<Sha256>,
}

#[napi]
pub struct DownloadWriter(Arc<Mutex<Option<DownloadPart>>>);

#[napi]
impl DownloadWriter {
    #[napi]
    pub fn write(&self, chunk: Buffer) -> AsyncTask<WriteDownload> {
        AsyncTask::new(WriteDownload(Arc::clone(&self.0), chunk))
    }

    #[napi]
    pub fn close(&self) -> AsyncTask<CloseDownload> {
        AsyncTask::new(CloseDownload(Arc::clone(&self.0)))
    }
}

pub struct OpenDownload {
    file: PathBuf,
    offset: Option<u64>,
    checksum: bool,
    cancelled: Arc<AtomicBool>,
}

impl Task for OpenDownload {
    type Output = Option<DownloadWriter>;
    type JsValue = Option<DownloadWriter>;

    fn compute(&mut self) -> Result<Self::Output> {
        if self.cancelled.load(Relaxed) {
            return Ok(None);
        }
        let append = self.offset.is_some();
        let prefix = self.offset.unwrap_or_default();
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .read(prefix > 0 && self.checksum)
            .append(append)
            .truncate(!append)
            .open(&self.file)?;
        if append && file.metadata()?.len() != prefix {
            return Err(Error::from_reason(
                "The partial download changed before resuming",
            ));
        }
        let mut digest = self.checksum.then(Sha256::new);
        if prefix > 0
            && let Some(digest) = &mut digest
        {
            file.rewind()?;
            let mut saved = (&mut file).take(prefix);
            if !hash_reader(
                &mut saved,
                digest,
                &self.cancelled,
                &mut vec![0; 1024 * 1024],
            )? {
                return Ok(None);
            }
            if saved.limit() != 0 {
                return Err(Error::from_reason(
                    "The partial download changed before resuming",
                ));
            }
        }
        let part = DownloadPart { file, digest };
        Ok(Some(DownloadWriter(Arc::new(Mutex::new(Some(part))))))
    }

    fn resolve(&mut self, _: Env, writer: Self::Output) -> Result<Self::JsValue> {
        Ok(writer)
    }
}

pub struct WriteDownload(Arc<Mutex<Option<DownloadPart>>>, Buffer);

impl Task for WriteDownload {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        let mut part = self
            .0
            .lock()
            .map_err(|error| Error::from_reason(error.to_string()))?;
        let part = part
            .as_mut()
            .ok_or_else(|| Error::from_reason("Download writer is closed"))?;
        part.file.write_all(&self.1)?;
        if let Some(digest) = &mut part.digest {
            digest.update(&self.1);
        }
        Ok(())
    }

    fn resolve(&mut self, _: Env, _: ()) -> Result<()> {
        Ok(())
    }
}

pub struct CloseDownload(Arc<Mutex<Option<DownloadPart>>>);

impl Task for CloseDownload {
    type Output = Option<String>;
    type JsValue = Option<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut part = self
            .0
            .lock()
            .map_err(|error| Error::from_reason(error.to_string()))?;
        Ok(part
            .take()
            .and_then(|part| part.digest)
            .map(|digest| format_digest(digest.finalize())))
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub struct DownloadIo(Arc<AtomicBool>);

#[napi]
impl DownloadIo {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self(Arc::default())
    }

    #[napi]
    pub fn cancel(&self) {
        self.0.store(true, Relaxed);
    }

    #[napi]
    pub fn hash(&self, file: String) -> AsyncTask<HashDownload> {
        AsyncTask::new(HashDownload(file.into(), Arc::clone(&self.0)))
    }

    #[napi]
    pub fn check_blobs(&self, dir: String, wanted: String) -> AsyncTask<CheckBlobs> {
        AsyncTask::new(CheckBlobs(dir.into(), wanted, Arc::clone(&self.0)))
    }

    #[napi]
    pub fn open(
        &self,
        file: String,
        offset: Option<i64>,
        checksum: bool,
    ) -> Result<AsyncTask<OpenDownload>> {
        let offset = offset
            .map(u64::try_from)
            .transpose()
            .map_err(|e| Error::from_reason(e.to_string()))?;
        Ok(AsyncTask::new(OpenDownload {
            file: file.into(),
            offset,
            checksum,
            cancelled: Arc::clone(&self.0),
        }))
    }
}

fn hash_reader(
    mut reader: impl Read,
    digest: &mut Sha256,
    cancelled: &AtomicBool,
    buffer: &mut [u8],
) -> io::Result<bool> {
    while !cancelled.load(Relaxed) {
        let read = reader.read(buffer)?;
        if read == 0 {
            return Ok(true);
        }
        digest.update(&buffer[..read]);
    }
    Ok(false)
}

pub struct HashDownload(PathBuf, Arc<AtomicBool>);

impl Task for HashDownload {
    type Output = Option<String>;
    type JsValue = Option<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        let file = File::open(&self.0)?;
        let mut digest = Sha256::new();
        Ok(
            hash_reader(file, &mut digest, &self.1, &mut vec![0; 1024 * 1024])?
                .then(|| format_digest(digest.finalize())),
        )
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[derive(Deserialize)]
struct BlobRequest(String, u64);

#[derive(Serialize)]
struct MissingBlob {
    hash: String,
    size: u64,
    remove: bool,
}

pub struct CheckBlobs(PathBuf, String, Arc<AtomicBool>);

impl Task for CheckBlobs {
    type Output = Option<String>;
    type JsValue = Option<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        let wanted: Vec<BlobRequest> =
            serde_json::from_str(&self.1).map_err(|error| Error::from_reason(error.to_string()))?;
        let mut missing = Vec::new();
        let mut buffer = vec![0; 1024 * 1024];
        for BlobRequest(hash, size) in wanted {
            if self.2.load(Relaxed) {
                return Ok(None);
            }
            if hash.len() != 64
                || !hash
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            {
                return Err(Error::from_reason("Invalid download cache hash"));
            }
            let path = self.0.join(&hash);
            let metadata = fs::metadata(&path).ok();
            if metadata
                .as_ref()
                .is_some_and(|meta| meta.is_file() && meta.len() == size)
            {
                let mut digest = Sha256::new();
                let hashed = File::open(&path)
                    .and_then(|file| hash_reader(file, &mut digest, &self.2, &mut buffer));
                if self.2.load(Relaxed) {
                    return Ok(None);
                }
                if matches!(hashed, Ok(true)) && format_digest(digest.finalize()) == hash {
                    continue;
                }
            }
            missing.push(MissingBlob {
                hash,
                size,
                remove: metadata.is_some(),
            });
        }
        serde_json::to_string(&missing)
            .map(Some)
            .map_err(|error| Error::from_reason(error.to_string()))
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}
