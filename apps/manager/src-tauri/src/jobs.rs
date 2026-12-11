use crate::{
    archive,
    catalog::{Catalog, Release, ReleaseCatalog},
    channel::{Channel as PackChannel, Index},
    games::Folders,
    packs,
    preferences::Preferences,
    product::Product,
    status::toc_version,
    storage,
    transaction::{cancelled, Slot, Workspace},
    version::Version,
};
use reqwest::{redirect, Client, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spoken_game_discovery::GameInstall;
use std::{
    collections::HashMap,
    fs,
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{async_runtime, ipc::Channel, State};
use tempfile::NamedTempFile;
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

const MAX_ZIP: u64 = 6 * 1024 * 1024 * 1024;

#[derive(Default, Clone)]
pub struct Jobs(Arc<Queue>);

#[derive(Default)]
struct Queue {
    serial: async_runtime::Mutex<()>,
    ids: AtomicU64,
    pending: Mutex<HashMap<String, CancellationToken>>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Install,
    Repair,
    Uninstall,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Queued,
    Downloading,
    Verifying,
    Extracting,
    Installing,
    Done,
    Error,
    Cancelled,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress<'a> {
    job_id: &'a str,
    game_id: &'a str,
    product_id: &'a str,
    action: Action,
    phase: Phase,
    received: u64,
    total: u64,
    bytes_per_second: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<&'a str>,
}

struct Job {
    id: String,
    game: GameInstall,
    product: Product,
    action: Action,
    token: CancellationToken,
    progress: Channel<serde_json::Value>,
    version: OnceLock<String>,
}

impl Job {
    fn send(&self, phase: Phase, version: Option<&str>, message: Option<&str>) {
        self.report(phase, version, message, (0, 0, 0));
    }

    fn report(
        &self,
        phase: Phase,
        version: Option<&str>,
        message: Option<&str>,
        (received, total, bytes_per_second): (u64, u64, u64),
    ) {
        let event = Progress {
            job_id: &self.id,
            game_id: &self.game.id,
            product_id: &self.product.id,
            action: self.action,
            phase,
            received,
            total,
            bytes_per_second,
            version: version.or_else(|| self.version.get().map(String::as_str)),
            message,
        };
        if let Ok(event) = serde_json::to_value(event) {
            let _ = self.progress.send(event);
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    version: Option<String>,
    #[serde(default)]
    repair: bool,
    #[serde(default)]
    remove: bool,
}

struct Settings {
    include_prereleases: bool,
    keep_downloads: bool,
    downloads: PathBuf,
}

#[derive(Serialize, Deserialize)]
pub struct Receipt {
    pub version: String,
    pub folders: Vec<String>,
    pub tag: String,
}

pub fn receipt(add_ons: &Path, product_id: &str) -> Result<Option<Receipt>, String> {
    let slot = Slot::Receipt(product_id.into());
    let target = slot.checked_target(add_ons)?;
    storage::read(&target)
}

fn selected(
    job: &Job,
    catalog: &Catalog,
    options: &Options,
    settings: &Settings,
    receipt: Option<&Receipt>,
) -> Result<Release, String> {
    if options.repair {
        if let Some(release) = catalog
            .latest(&job.product.id, settings.include_prereleases)
            .filter(|r| r.tag.starts_with("channel/"))
        {
            return Ok(release.clone());
        }
        let version = job
            .product
            .allowed()
            .find(|folder| job.game.add_ons_path.join(folder).exists())
            .and_then(|folder| {
                toc_version(&job.game.add_ons_path, folder).or_else(|| {
                    receipt
                        .filter(|r| r.folders.contains(folder))
                        .map(|r| r.version.clone())
                })
            })
            .ok_or("No installed version was found to repair.")?;
        return catalog
            .release(&job.product.id, &version)
            .cloned()
            .ok_or_else(|| format!("Version {version} is no longer in the release list."));
    }
    let release = match options.version.as_deref() {
        Some(version) => catalog.release(&job.product.id, version),
        None => catalog.latest(&job.product.id, settings.include_prereleases),
    };
    release
        .cloned()
        .ok_or_else(|| "No matching release is available. Refresh the release list.".into())
}

fn ordinary_download_dir(path: &Path, game: &GameInstall) -> Result<(), String> {
    if !path.is_absolute()
        || path
            .components()
            .any(|component| matches!(component, Component::ParentDir))
        || (cfg!(windows) && path.to_string_lossy().starts_with(r"\\"))
    {
        return Err("Choose an absolute downloads folder on a local drive.".into());
    }
    let root = game.root.canonicalize().map_err(|e| e.to_string())?;
    let mut canonical = path.to_path_buf();
    let mut tail = Vec::new();
    loop {
        match canonical.canonicalize() {
            Ok(mut at) => {
                at.extend(tail.iter().rev());
                let comparable = |p: &Path| {
                    if cfg!(any(windows, target_os = "macos")) {
                        PathBuf::from(p.to_string_lossy().to_lowercase())
                    } else {
                        p.to_path_buf()
                    }
                };
                if comparable(&at).starts_with(comparable(&root)) {
                    return Err("Choose a downloads folder outside the game folder.".into());
                }
                return fs::create_dir_all(path)
                    .map_err(|e| format!("Could not open the downloads folder: {e}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                tail.push(
                    canonical
                        .file_name()
                        .ok_or("The downloads folder does not exist.")?
                        .to_os_string(),
                );
                canonical.pop();
            }
            Err(e) => return Err(format!("Could not open the downloads folder: {e}")),
        }
    }
}

fn asset_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.host_str() == Some("github.com")
        && url
            .path()
            .starts_with("/rusty-key/spoken-wow/releases/download/")
}

fn asset_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(concat!("SpokenManagerTauri/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .redirect(redirect::Policy::custom(|attempt| {
            let url = attempt.url();
            if attempt.previous().len() < 5
                && (asset_url(url)
                    || (url.scheme() == "https"
                        && url.port().is_none()
                        && url.username().is_empty()
                        && url.password().is_none()
                        && matches!(
                            url.host_str(),
                            Some(
                                "release-assets.githubusercontent.com"
                                    | "objects.githubusercontent.com"
                            )
                        )))
            {
                attempt.follow()
            } else {
                attempt.error("Unexpected release download redirect")
            }
        }))
        .build()
        .map_err(|e| e.to_string())
}

pub(crate) async fn download(
    client: &Client,
    url: Url,
    size: u64,
    expected: Option<&str>,
    directory: &Path,
    token: &CancellationToken,
    mut on_bytes: impl FnMut(u64),
) -> Result<NamedTempFile, String> {
    let operation = async {
        let response = client
            .get(url)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|e| format!("Could not download the release: {e}"))?;
        if response
            .content_length()
            .is_some_and(|length| length != size)
        {
            return Err("The download size differs from the release list.".into());
        }
        let temporary = NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
        let mut file = tokio::fs::File::from_std(temporary.reopen().map_err(|e| e.to_string())?);
        let mut response = response;
        let mut received = 0;
        let mut hash = Sha256::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|e| format!("Download failed: {e}"))?
        {
            received += chunk.len() as u64;
            if received > size {
                return Err("The download is larger than the release list reports.".into());
            }
            hash.update(&chunk);
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
            on_bytes(received);
        }
        file.sync_all().await.map_err(|e| e.to_string())?;
        if received != size {
            return Err("The download ended before the full release was received.".into());
        }
        if expected.is_some_and(|wanted| hex::encode(hash.finalize()) != wanted) {
            return Err(
                "The download checksum did not match. Your installation was left alone.".into(),
            );
        }
        Ok(temporary)
    };
    tokio::select! {
        biased;
        _ = token.cancelled() => Err("Cancelled.".into()),
        result = operation => result,
    }
}

fn prepare_changes(
    product: &Product,
    work: &Workspace,
    folders: &[String],
    previous: Option<&Receipt>,
    release: Option<&Release>,
) -> Result<Vec<(Slot, bool)>, String> {
    let allowed = |folder: &String| product.allowed().any(|name| name == folder);
    let mut old: Vec<_> = if let Some(previous) = previous {
        previous
            .folders
            .iter()
            .filter(|f| allowed(f))
            .cloned()
            .collect()
    } else if release.is_none() {
        product.allowed().cloned().collect()
    } else {
        vec![]
    };
    if release.is_some() {
        old.extend(product.legacy.iter().cloned());
    }
    old.retain(|f| !folders.contains(f));
    old.sort_unstable();
    old.dedup();
    let mut changes = Vec::new();
    for (folder, install) in folders
        .iter()
        .map(|f| (f, true))
        .chain(old.iter().map(|f| (f, false)))
    {
        if !product.spoken() {
            changes.push((Slot::Pack(folder.clone()), false));
        }
        changes.push((Slot::Addon(folder.clone()), install));
    }
    let slot = Slot::Receipt(product.id.clone());
    if let Some(release) = release {
        storage::write(
            &work.staged(&slot),
            &Receipt {
                version: release.version.clone(),
                folders: folders.to_vec(),
                tag: release.tag.clone(),
            },
        )?;
    }
    changes.push((slot, release.is_some()));
    Ok(changes)
}

async fn download_zip(
    job: &Job,
    release: &Release,
    settings: &Settings,
) -> Result<NamedTempFile, String> {
    let url = Url::parse(&release.asset_url).map_err(|_| "Invalid release address.")?;
    if !asset_url(&url) || release.asset_size == 0 || release.asset_size > MAX_ZIP {
        return Err("The release does not name a supported ZIP download.".into());
    }
    ordinary_download_dir(&settings.downloads, &job.game)?;
    let total = release.asset_size;
    if fs2::available_space(&settings.downloads).map_err(|e| e.to_string())? < total {
        return Err("There is not enough space to download this release.".into());
    }
    job.report(Phase::Downloading, None, None, (0, total, 0));
    let started = Instant::now();
    let mut last = started;
    let temporary = download(
        &asset_client()?,
        url,
        total,
        release
            .digest
            .as_deref()
            .and_then(|d| d.strip_prefix("sha256:")),
        &settings.downloads,
        &job.token,
        |received| {
            if last.elapsed() >= Duration::from_millis(100) || received == total {
                last = Instant::now();
                let bps = (received as f64 / started.elapsed().as_secs_f64().max(0.01)) as u64;
                job.report(Phase::Downloading, None, None, (received, total, bps));
            }
        },
    )
    .await?;
    job.report(Phase::Verifying, None, None, (total, total, 0));
    Ok(temporary)
}

struct StagedZip {
    temporary: NamedTempFile,
    folders: Vec<String>,
}

async fn stage_zip(
    job: Arc<Job>,
    work: &Workspace,
    product: &Product,
    release: &Release,
    settings: &Settings,
) -> Result<StagedZip, String> {
    let temporary = download_zip(&job, release, settings).await?;
    let staging = work.staged_addons();
    let product = product.clone();
    async_runtime::spawn_blocking(move || {
        job.send(Phase::Extracting, None, None);
        let mut last = Instant::now();
        let folders = archive::extract(
            temporary.path(),
            &staging,
            &product,
            &job.token,
            |done, size| {
                if last.elapsed() >= Duration::from_millis(100) || done == size {
                    last = Instant::now();
                    job.report(Phase::Extracting, None, None, (done, size, 0));
                }
            },
        )?;
        Ok(StagedZip { temporary, folders })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn retain_zip(staged: StagedZip, product: &Product, release: &Release, settings: &Settings) {
    if !settings.keep_downloads {
        return;
    }
    let clean: String = release
        .version
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let path = settings
        .downloads
        .join(format!("{}-{clean}.zip", product.id));
    let _ = staged.temporary.persist_noclobber(path);
}

async fn install_zip(
    job: Arc<Job>,
    work: Workspace,
    previous: Option<Receipt>,
    release: Release,
    settings: Settings,
) -> Result<&'static str, String> {
    let staged = stage_zip(Arc::clone(&job), &work, &job.product, &release, &settings).await?;
    async_runtime::spawn_blocking(move || {
        let changes = prepare_changes(
            &job.product,
            &work,
            &staged.folders,
            previous.as_ref(),
            Some(&release),
        )?;
        job.send(Phase::Installing, None, None);
        work.commit(changes, &job.token)?;
        retain_zip(staged, &job.product, &release, &settings);
        Ok(match job.action {
            Action::Repair => "Repaired. Reload or restart the game.",
            _ => "Installed. Reload or restart the game.",
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

async fn install_packs(
    job: Arc<Job>,
    work: Workspace,
    previous: Option<Receipt>,
    release: Release,
    index: Option<&Index>,
    catalog: &Catalog,
    settings: Settings,
) -> Result<&'static str, String> {
    let folders = &job.product.folders;
    let refs = index
        .and_then(|index| index.manifests(folders))
        .filter(|refs| {
            release
                .tag
                .strip_prefix("channel/")
                .is_some_and(|tag| tag.split('+').eq(refs.iter().map(|r| r.rev.as_str())))
        })
        .ok_or("The voice pack release changed. Refresh the release list and try again.")?;
    let meets_requirements = |version: &str| {
        Version::parse(version).is_some_and(|version| {
            refs.iter()
                .all(|r| Version::parse(&r.spoken).is_some_and(|min| version.compare(&min).is_ge()))
        })
    };
    let installed = toc_version(work.add_ons(), "Spoken");
    let dependency = if !installed.as_deref().is_some_and(meets_requirements) {
        let product = Product::from_id("spoken".into()).unwrap();
        for folder in product.allowed() {
            Slot::Addon(folder.clone()).checked_target(work.add_ons())?;
        }
        let dependency_release = catalog.latest("spoken", settings.include_prereleases)
            .filter(|r| meets_requirements(&r.version))
            .ok_or("No compatible Spoken release is available. Refresh the release list or install Spoken first.")?;
        job.send(
            Phase::Verifying,
            None,
            Some("This voice pack needs a newer Spoken addon."),
        );
        let staged = stage_zip(
            Arc::clone(&job),
            &work,
            &product,
            dependency_release,
            &settings,
        )
        .await?;
        if !toc_version(&work.staged_addons(), "Spoken")
            .as_deref()
            .is_some_and(meets_requirements)
        {
            return Err(
                "The downloaded Spoken ZIP does not satisfy this voice pack's requirements.".into(),
            );
        }
        let saved = receipt(work.add_ons(), &product.id)?;
        Some((product, dependency_release.clone(), staged, saved))
    } else {
        None
    };
    packs::stage(&work, &refs, &job.token, |phase, progress| {
        job.report(phase, None, None, progress)
    })
    .await?;
    async_runtime::spawn_blocking(move || {
        let mut changes = prepare_changes(
            &job.product,
            &work,
            &job.product.folders,
            previous.as_ref(),
            Some(&release),
        )?;
        for (slot, put_new) in &mut changes {
            if let Slot::Pack(folder) = slot {
                *put_new = job.product.folders.contains(folder);
            }
        }
        if let Some((product, release, staged, old)) = &dependency {
            let mut base =
                prepare_changes(product, &work, &staged.folders, old.as_ref(), Some(release))?;
            base.extend(changes);
            changes = base;
        }
        job.send(Phase::Installing, None, None);
        work.commit(changes, &job.token)?;
        if let Some((product, release, staged, _)) = dependency {
            retain_zip(staged, &product, &release, &settings);
        }
        Ok(match job.action {
            Action::Repair => "Repaired. Reload or restart the game.",
            _ => "Installed. Reload or restart the game.",
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

async fn run(
    job: Arc<Job>,
    catalog: Arc<Catalog>,
    index: Option<Arc<Index>>,
    options: Options,
    settings: Settings,
) -> Result<&'static str, String> {
    cancelled(&job.token)?;
    let prepare_job = Arc::clone(&job);
    let (work, previous) = async_runtime::spawn_blocking(move || {
        let job = prepare_job;
        let work = Workspace::open(&job.game)?;
        for folder in job.product.allowed() {
            Slot::Addon(folder.clone()).checked_target(work.add_ons())?;
        }
        let previous = receipt(work.add_ons(), &job.product.id)?;
        Ok::<_, String>((work, previous))
    })
    .await
    .map_err(|e| e.to_string())??;
    if options.remove {
        return async_runtime::spawn_blocking(move || {
            let changes = prepare_changes(&job.product, &work, &[], previous.as_ref(), None)?;
            job.send(
                Phase::Installing,
                None,
                Some("Moving the installed folders to a backup."),
            );
            work.commit(changes, &job.token)?;
            Ok("Removed. Reload or restart the game.")
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    let release = selected(&job, &catalog, &options, &settings, previous.as_ref())?;
    let _ = job.version.set(release.version.clone());
    if release.tag.starts_with("channel/") {
        return install_packs(
            job,
            work,
            previous,
            release,
            index.as_deref(),
            &catalog,
            settings,
        )
        .await;
    }
    install_zip(job, work, previous, release, settings).await
}

#[tauri::command]
pub async fn start_job(
    game_id: String,
    product_id: String,
    options: Options,
    progress: Channel<serde_json::Value>,
    folders: State<'_, Folders>,
    catalog: State<'_, ReleaseCatalog>,
    channel: State<'_, PackChannel>,
    preferences: State<'_, Preferences>,
    jobs: State<'_, Jobs>,
) -> Result<String, String> {
    let game = folders
        .game(&game_id)
        .ok_or("That game is not in the list any more.")?;
    if !matches!(game.flavor, "forever" | "classic_era" | "anniversary") {
        return Err("Spoken does not support this game version.".into());
    }
    let product = Product::from_id(product_id).ok_or("Unknown product.")?;
    let raw = preferences.settings()?;
    let downloads = raw
        .get("downloadsPath")
        .and_then(|v| v.as_str())
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| preferences.directory().join("downloads"));
    let settings = Settings {
        include_prereleases: raw
            .get("includePrereleases")
            .and_then(|v| v.as_bool())
            .unwrap_or_default(),
        keep_downloads: raw
            .get("keepDownloads")
            .and_then(|v| v.as_bool())
            .unwrap_or_default(),
        downloads,
    };
    let action = if options.remove {
        Action::Uninstall
    } else if options.repair {
        Action::Repair
    } else {
        Action::Install
    };
    let queue = Arc::clone(&jobs.0);
    let id = format!("job-{}", queue.ids.fetch_add(1, Ordering::Relaxed) + 1);
    let token = CancellationToken::new();
    queue
        .pending
        .lock()
        .unwrap()
        .insert(id.clone(), token.clone());
    let job = Arc::new(Job {
        id: id.clone(),
        game,
        product,
        action,
        token,
        progress,
        version: OnceLock::new(),
    });
    job.send(Phase::Queued, None, None);
    let catalog = catalog.current();
    let index = channel.index().await;
    async_runtime::spawn(async move {
        let result = tokio::select! {
            biased;
            _ = job.token.cancelled() => Err("Cancelled.".into()),
            _guard = queue.serial.lock() => run(Arc::clone(&job), catalog, index, options, settings).await,
        };
        queue.pending.lock().unwrap().remove(&job.id);
        match result {
            Ok(message) => job.send(Phase::Done, None, Some(message)),
            Err(error) if error == "Cancelled." => job.send(Phase::Cancelled, None, Some(&error)),
            Err(error) => job.send(Phase::Error, None, Some(&error)),
        }
    });
    Ok(id)
}

#[tauri::command]
pub fn cancel_job(job_id: String, jobs: State<'_, Jobs>) {
    if let Some(token) = jobs.0.pending.lock().unwrap().get(&job_id) {
        token.cancel();
    }
}
