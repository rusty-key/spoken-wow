use crate::{
    channel::{self, Channel, Index},
    storage,
    version::Version,
};
use regex::Regex;
use reqwest::{header, Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{async_runtime, State};

const RELEASES_URL: &str = "https://api.github.com/repos/rusty-key/spoken-wow/releases";
const PER_PAGE: usize = 100;
const MAX_PAGES: usize = 5;
const MAX_RESPONSE: usize = 8 * 1024 * 1024;
const REFRESH_INTERVAL: Duration = Duration::from_secs(15 * 60);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetRule {
    tag_prefix: String,
    asset_pattern: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogProduct {
    id: String,
    #[serde(flatten)]
    rule: AssetRule,
    legacy: Option<AssetRule>,
    folders: Option<Vec<String>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    product_id: String,
    pub tag: String,
    pub version: String,
    prerelease: bool,
    published_at: String,
    notes: String,
    asset_name: String,
    pub asset_size: u64,
    pub asset_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub digest: Option<String>,
    html_url: String,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    fetched_at: Option<String>,
    offline: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    releases: BTreeMap<String, Vec<Release>>,
    #[serde(skip)]
    replaced_releases: BTreeMap<String, Vec<Release>>,
}

impl Catalog {
    pub fn has_releases(&self, id: &str) -> bool {
        self.releases.contains_key(id)
    }

    pub fn latest(&self, id: &str, include_prereleases: bool) -> Option<&Release> {
        self.releases
            .get(id)?
            .iter()
            .find(|r| include_prereleases || !r.prerelease)
    }

    pub fn release(&self, id: &str, version: &str) -> Option<&Release> {
        self.releases
            .get(id)
            .into_iter()
            .flatten()
            .chain(self.replaced_releases.get(id).into_iter().flatten())
            .find(|release| release.version == version)
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct GithubCache {
    fetched_at: Option<String>,
    pages: Vec<GithubPage>,
}

#[derive(Deserialize, Serialize)]
struct GithubPage {
    etag: Option<String>,
    releases: Vec<Value>,
}

pub struct ReleaseCatalog {
    file: PathBuf,
    latest: Mutex<Arc<Catalog>>,
    refresh: async_runtime::Mutex<Refresh>,
}

#[derive(Default)]
struct Refresh {
    last_attempt: Option<Instant>,
    cached: Option<GithubCache>,
}

impl ReleaseCatalog {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            file: directory.join("github-releases.json"),
            latest: Mutex::default(),
            refresh: async_runtime::Mutex::default(),
        }
    }

    pub fn current(&self) -> Arc<Catalog> {
        self.latest.lock().unwrap().clone()
    }

    fn publish(&self, catalog: Catalog) -> Catalog {
        *self.latest.lock().unwrap() = Arc::new(catalog.clone());
        catalog
    }

    fn cached(&self) -> GithubCache {
        storage::read(&self.file).unwrap_or_else(|error| {
            eprintln!("{error}");
            GithubCache::default()
        })
    }
}

fn text<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key)?.as_str()
}

pub fn https_url(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https"
            && u.host_str().is_some()
            && u.username().is_empty()
            && u.password().is_none()
    })
}

fn pick_asset<'a>(release: &'a Value, pattern: &Regex) -> Option<&'a Value> {
    release.get("assets")?.as_array()?.iter().find(|a| {
        text(a, "name").is_some_and(|n| pattern.is_match(n))
            && text(a, "browser_download_url").is_some_and(https_url)
            && a.get("size").and_then(Value::as_u64).is_some()
            && a.get("state")
                .is_none_or(|state| state.as_str() == Some("uploaded"))
    })
}

fn tagged_version<'a>(tag: &'a str, rule: &AssetRule) -> Option<&'a str> {
    tag.strip_prefix(&rule.tag_prefix)?.strip_prefix("/v")
}

fn build_catalog(
    cache: &GithubCache,
    products: &[CatalogProduct],
    error: Option<String>,
) -> Catalog {
    let mut releases = BTreeMap::new();
    for product in products {
        let Ok(pattern) = Regex::new(&product.rule.asset_pattern) else {
            continue;
        };
        let legacy = product
            .legacy
            .as_ref()
            .and_then(|rule| Some((rule, Regex::new(&rule.asset_pattern).ok()?)));
        let mut list = Vec::new();
        for release in cache.pages.iter().flat_map(|page| &page.releases) {
            if release.get("draft").and_then(Value::as_bool) == Some(true) {
                continue;
            }
            let Some(tag) = text(release, "tag_name") else {
                continue;
            };
            let matched = tagged_version(tag, &product.rule)
                .and_then(|version| {
                    let asset = pick_asset(release, &pattern).or_else(|| {
                        let (rule, old_pattern) = legacy.as_ref()?;
                        (rule.tag_prefix == product.rule.tag_prefix)
                            .then(|| pick_asset(release, old_pattern))
                            .flatten()
                    })?;
                    Some((version, asset))
                })
                .or_else(|| {
                    let (rule, old_pattern) = legacy.as_ref()?;
                    Some((
                        tagged_version(tag, rule)?,
                        pick_asset(release, old_pattern)?,
                    ))
                });
            let Some((version, asset)) = matched else {
                continue;
            };
            let Some(parsed) = Version::parse(version) else {
                continue;
            };
            let digest = text(asset, "digest")
                .map(str::to_ascii_lowercase)
                .filter(|value| {
                    value.strip_prefix("sha256:").is_some_and(|hex| {
                        hex.len() == 64 && hex.bytes().all(|byte| byte.is_ascii_hexdigit())
                    })
                });
            let prerelease = parsed.prerelease()
                || release.get("prerelease").and_then(Value::as_bool) == Some(true);
            list.push((
                parsed,
                Release {
                    product_id: product.id.clone(),
                    tag: tag.into(),
                    version: version.into(),
                    prerelease,
                    published_at: text(release, "published_at")
                        .or_else(|| text(release, "created_at"))
                        .unwrap_or_default()
                        .into(),
                    notes: text(release, "body").unwrap_or_default().into(),
                    asset_name: text(asset, "name").unwrap().into(),
                    asset_size: asset["size"].as_u64().unwrap(),
                    asset_url: text(asset, "browser_download_url").unwrap().into(),
                    digest,
                    html_url: text(release, "html_url")
                        .filter(|url| https_url(url))
                        .unwrap_or_default()
                        .into(),
                },
            ));
        }
        list.sort_by(|(av, a), (bv, b)| {
            bv.compare(av)
                .then_with(|| a.prerelease.cmp(&b.prerelease))
                .then_with(|| b.published_at.cmp(&a.published_at))
        });
        if !list.is_empty() {
            releases.insert(
                product.id.clone(),
                list.into_iter().map(|(_, release)| release).collect(),
            );
        }
    }
    Catalog {
        fetched_at: cache.fetched_at.clone(),
        offline: error.is_some(),
        error,
        releases,
        replaced_releases: BTreeMap::new(),
    }
}

pub fn http_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(concat!("SpokenManagerTauri/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())
}

pub async fn bounded_body(response: reqwest::Response) -> Result<Vec<u8>, String> {
    bounded_body_with_limit(response, MAX_RESPONSE).await
}

pub async fn bounded_body_with_limit(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if body.len() + chunk.len() > limit {
            return Err("The release response was larger than expected.".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

async fn fetch_github(
    client: &Client,
    url: &str,
    cache: &GithubCache,
) -> Result<GithubCache, String> {
    let mut pages = Vec::new();
    for i in 0..MAX_PAGES {
        let mut request = client
            .get(url)
            .query(&[("per_page", PER_PAGE), ("page", i + 1)])
            .header(header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        let previous = cache.pages.get(i);
        if let Some(etag) = previous.and_then(|c| c.etag.as_ref()) {
            request = request.header(header::IF_NONE_MATCH, etag);
        }
        let response = request
            .send()
            .await
            .map_err(|e| format!("Could not reach GitHub ({e})."))?;
        let status = response.status();
        let page = if status == StatusCode::NOT_MODIFIED {
            let prev =
                previous.ok_or("GitHub returned an empty response without a cached page.")?;
            GithubPage {
                etag: prev.etag.clone(),
                releases: prev.releases.clone(),
            }
        } else if status.is_success() {
            let etag = response
                .headers()
                .get(header::ETAG)
                .and_then(|e| e.to_str().ok())
                .map(str::to_owned);
            let releases = serde_json::from_slice(&bounded_body(response).await?)
                .map_err(|_| "GitHub sent a release list the manager could not read.")?;
            GithubPage { etag, releases }
        } else {
            return Err(format!("GitHub answered with an error ({status})."));
        };
        let last = page.releases.len() < PER_PAGE;
        pages.push(page);
        if last {
            break;
        }
    }
    Ok(GithubCache {
        fetched_at: Some(chrono::Utc::now().to_rfc3339()),
        pages,
    })
}

#[tauri::command]
pub async fn load_catalog(
    state: State<'_, ReleaseCatalog>,
    channel: State<'_, Channel>,
    products: Vec<CatalogProduct>,
) -> Result<Catalog, String> {
    let Ok(mut refresh) = state.refresh.try_lock() else {
        return Ok((*state.current()).clone());
    };
    if refresh.cached.is_some() {
        return Ok((*state.current()).clone());
    }
    let cached = refresh.cached.insert(state.cached());
    let catalog = build_catalog(cached, &products, None);
    Ok(state.publish(with_channel(
        catalog,
        &products,
        channel.index().await.as_deref(),
    )))
}

#[tauri::command]
pub async fn refresh_catalog(
    state: State<'_, ReleaseCatalog>,
    channel: State<'_, Channel>,
    products: Vec<CatalogProduct>,
    force: bool,
) -> Result<Catalog, String> {
    let mut refresh = state.refresh.lock().await;
    if !force
        && refresh
            .last_attempt
            .is_some_and(|at| at.elapsed() < REFRESH_INTERVAL)
    {
        return Ok((*state.current()).clone());
    }
    let cached = refresh.cached.get_or_insert_with(|| state.cached());
    let result = match http_client() {
        Ok(client) => fetch_github(&client, RELEASES_URL, cached).await,
        Err(error) => Err(error),
    };
    let catalog = match result {
        Ok(next) => {
            if let Err(error) = storage::write(&state.file, &next) {
                eprintln!("{error}");
            }
            *cached = next;
            build_catalog(cached, &products, None)
        }
        Err(error) => build_catalog(cached, &products, Some(error)),
    };
    refresh.last_attempt = Some(Instant::now());
    Ok(state.publish(with_channel(
        catalog,
        &products,
        channel.index().await.as_deref(),
    )))
}

fn with_channel(
    mut catalog: Catalog,
    products: &[CatalogProduct],
    index: Option<&Index>,
) -> Catalog {
    let Some(index) = index else {
        return catalog;
    };
    for product in products {
        let Some(pack) = product
            .folders
            .as_deref()
            .and_then(|folders| index.release(folders))
        else {
            continue;
        };
        if let Some(replaced) = catalog.releases.remove(&product.id) {
            catalog
                .replaced_releases
                .insert(product.id.clone(), replaced);
        }
        catalog.releases.insert(
            product.id.clone(),
            vec![Release {
                product_id: product.id.clone(),
                tag: format!("channel/{}", pack.revs.join("+")),
                version: pack.newest,
                prerelease: false,
                published_at: pack.released_at,
                notes: pack.notes,
                asset_name: String::new(),
                asset_size: pack.size,
                asset_url: channel::base_url().into(),
                digest: None,
                html_url: String::new(),
            }],
        );
    }
    catalog
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    #[ignore = "performance benchmark"]
    fn benchmark_cached_release_catalog() {
        use crate::benchmark::{measure, timed};
        let profile = tempfile::tempdir().unwrap();
        let state = ReleaseCatalog::new(profile.path().to_path_buf());
        let cache = GithubCache {
            fetched_at: Some("2026-12-11T00:00:00Z".into()),
            pages: (0..4)
                .map(|page| GithubPage {
                    etag: None,
                    releases: (0..100)
                        .map(|i| {
                            let product = i % 20;
                            let version = format!("1.{}.{}", page, i / 20);
                            json!({
                                "tag_name": format!("pack-{product}/v{version}"),
                                "assets": [{
                                    "name": format!("Pack-{product}.zip"),
                                    "size": 42,
                                    "browser_download_url": "https://github.com/asset.zip"
                                }]
                            })
                        })
                        .collect(),
                })
                .collect(),
        };
        storage::write(&state.file, &cache).unwrap();
        let products = (0..20)
            .map(|i| {
                serde_json::from_value::<CatalogProduct>(json!({
                    "id": format!("pack-{i}"),
                    "tagPrefix": format!("pack-{i}"),
                    "assetPattern": format!("^Pack-{i}\\.zip$")
                }))
                .unwrap()
            })
            .collect::<Vec<_>>();
        measure(
            "Read and match 400 cached releases across 20 products",
            || {
                let (elapsed, catalog) = timed(|| build_catalog(&state.cached(), &products, None));
                assert_eq!(catalog.releases.len(), 20);
                for product in &products {
                    assert_eq!(catalog.latest(&product.id, false).unwrap().version, "1.3.4");
                }
                elapsed
            },
        );
    }

    #[test]
    fn builds_a_cached_catalog_with_legacy_releases_and_prereleases() {
        let asset = |name| {
            json!({
                "name": name, "state": "uploaded", "size": 42,
                "browser_download_url": "https://github.com/asset.zip"
            })
        };
        let cache = GithubCache {
            fetched_at: Some("2026-12-11T00:00:00Z".into()),
            pages: vec![GithubPage {
                etag: None,
                releases: vec![
                    json!({"tag_name":"places/v3", "draft":true, "assets":[asset("Places.zip")]}),
                    json!({"tag_name":"places/v2-alpha.10", "assets":[asset("Places.zip")]}),
                    json!({"tag_name":"places/v2-alpha.2", "assets":[asset("Places.zip")]}),
                    json!({"tag_name":"zones/v1.1", "assets":[asset("Zones.zip")]}),
                    json!({"tag_name":"places/v9", "assets":[asset("Wrong.zip")]}),
                ],
            }],
        };
        let products: Vec<CatalogProduct> = serde_json::from_value(json!([{
            "id": "places", "tagPrefix": "places", "assetPattern": "^Places\\.zip$",
            "legacy": { "tagPrefix": "zones", "assetPattern": "^Zones\\.zip$" }
        }]))
        .unwrap();
        let catalog = build_catalog(&cache, &products, Some("Offline".into()));
        assert!(catalog.offline);
        assert_eq!(catalog.latest("places", false).unwrap().version, "1.1");
        assert_eq!(
            catalog.latest("places", true).unwrap().version,
            "2-alpha.10"
        );
        assert_eq!(catalog.releases["places"].len(), 3);
    }
}
