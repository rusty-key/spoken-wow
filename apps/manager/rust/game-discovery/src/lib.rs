mod discovery;
mod games;

pub use games::{GameInstall, Source, resolve};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

pub fn scan(home: &Path, manual: &[PathBuf]) -> Vec<GameInstall> {
    let paths = discovery::discover_paths(home);
    let mut seen = HashSet::new();
    paths
        .iter()
        .flat_map(|p| resolve(p, Source::Auto))
        .chain(manual.iter().flat_map(|p| resolve(p, Source::Manual)))
        .filter(|game| seen.insert(game.id.clone()))
        .collect()
}
