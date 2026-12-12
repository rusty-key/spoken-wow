use crate::storage;
use spoken_game_discovery::{resolve, scan, GameInstall, Source};
use std::{collections::BTreeMap, path::PathBuf, sync::Mutex};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State};

pub struct Folders {
    picked: Mutex<Option<PathBuf>>,
    manual_file: Mutex<PathBuf>,
    games: Mutex<BTreeMap<String, GameInstall>>,
}

impl Folders {
    pub fn new(manual_file: PathBuf) -> Self {
        Self {
            picked: Mutex::default(),
            manual_file: Mutex::new(manual_file),
            games: Mutex::default(),
        }
    }

    pub fn game(&self, id: &str) -> Option<GameInstall> {
        self.games.lock().unwrap().get(id).cloned()
    }

    fn saved(&self) -> Result<Vec<PathBuf>, String> {
        let path = self.manual_file.lock().unwrap();
        let manual: BTreeMap<String, PathBuf> = storage::read(&path)?;
        Ok(manual.into_values().collect())
    }

    fn update(&self, change: impl FnOnce(&mut BTreeMap<String, PathBuf>)) -> Result<(), String> {
        let path = self.manual_file.lock().unwrap();
        let mut manual = storage::read(&path)?;
        change(&mut manual);
        storage::write(&path, &manual)
    }
}

#[tauri::command]
pub async fn scan_games(
    app: AppHandle,
    folders: State<'_, Folders>,
) -> Result<Vec<GameInstall>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let manual = folders.saved()?;
    let games = spawn_blocking(move || scan(&home, &manual))
        .await
        .map_err(|e| e.to_string())?;
    *folders.games.lock().unwrap() = games
        .iter()
        .map(|game| (game.id.clone(), game.clone()))
        .collect();
    Ok(games)
}

#[tauri::command]
pub async fn pick_folder(folders: State<'_, Folders>) -> Result<Option<PathBuf>, String> {
    let selected = rfd::AsyncFileDialog::new()
        .pick_folder()
        .await
        .map(|file| file.path().to_owned());
    if selected
        .as_ref()
        .is_some_and(|path| path.to_str().is_none())
    {
        return Err("This folder name cannot be displayed. Choose another folder.".into());
    }
    *folders.picked.lock().unwrap() = selected.clone();
    Ok(selected)
}

#[tauri::command]
pub async fn add_game(
    path: PathBuf,
    folders: State<'_, Folders>,
) -> Result<Vec<GameInstall>, String> {
    // Only the native picker can authorize a path outside the automatic search.
    if folders.picked.lock().unwrap().take().as_ref() != Some(&path) {
        return Err("Choose the game folder again.".into());
    }
    let games = spawn_blocking(move || resolve(&path, Source::Manual))
        .await
        .map_err(|e| e.to_string())?;
    if !games.is_empty() {
        folders.update(|manual| {
            for game in &games {
                manual.insert(game.id.clone(), game.root.clone());
            }
        })?;
        folders
            .games
            .lock()
            .unwrap()
            .extend(games.iter().map(|game| (game.id.clone(), game.clone())));
    }
    Ok(games)
}

#[tauri::command]
pub async fn remove_game(id: String, folders: State<'_, Folders>) -> Result<(), String> {
    folders.update(|manual| {
        manual.remove(&id);
    })?;
    folders.games.lock().unwrap().remove(&id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "performance benchmark"]
    fn benchmark_saved_folders() {
        use crate::benchmark::{measure, timed};
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("game-folders.json");
        let game = directory.path().join("WoW/_forever_");
        let folders = Folders::new(file.clone());
        measure("Save, reopen and remove a custom folder", || {
            let (elapsed, reopened) = timed(|| {
                folders
                    .update(|manual| {
                        manual.insert("forever".into(), game.clone());
                    })
                    .unwrap();
                let reopened = Folders::new(file.clone());
                let saved = reopened.saved().unwrap();
                reopened
                    .update(|manual| {
                        manual.remove("forever");
                    })
                    .unwrap();
                saved
            });
            assert_eq!(reopened, [game.clone()]);
            assert!(folders.saved().unwrap().is_empty());
            elapsed
        });
    }

    #[test]
    fn added_and_removed_folders_survive_reopening() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("game-folders.json");
        let game = directory.path().join("WoW/_forever_");
        let folders = Folders::new(file.clone());
        assert!(folders.saved().unwrap().is_empty());
        folders
            .update(|manual| {
                manual.insert("forever".into(), game.clone());
            })
            .unwrap();

        let reopened = Folders::new(file.clone());
        assert_eq!(reopened.saved().unwrap(), [game]);
        reopened
            .update(|manual| {
                manual.remove("forever");
            })
            .unwrap();

        assert!(Folders::new(file).saved().unwrap().is_empty());
    }

    #[test]
    fn unreadable_storage_is_preserved_when_an_update_fails() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("game-folders.json");
        std::fs::write(&file, "{").unwrap();
        let folders = Folders::new(file.clone());
        assert!(folders.update(|manual| manual.clear()).is_err());
        assert_eq!(std::fs::read_to_string(file).unwrap(), "{");
    }
}
