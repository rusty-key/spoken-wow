use spoken_game_discovery::{resolve, scan, GameInstall, Source};
use std::{collections::BTreeMap, path::PathBuf, sync::Mutex};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State};

#[derive(Default)]
pub struct Folders {
    picked: Mutex<Option<PathBuf>>,
    manual: Mutex<BTreeMap<String, PathBuf>>,
}

#[tauri::command]
pub async fn scan_games(
    app: AppHandle,
    folders: State<'_, Folders>,
) -> Result<Vec<GameInstall>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let manual: Vec<_> = folders.manual.lock().unwrap().values().cloned().collect();
    spawn_blocking(move || scan(&home, &manual))
        .await
        .map_err(|e| e.to_string())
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
    let mut manual = folders.manual.lock().unwrap();
    for game in &games {
        manual.insert(game.id.clone(), game.root.clone());
    }
    Ok(games)
}

#[tauri::command]
pub fn remove_game(id: String, folders: State<'_, Folders>) {
    folders.manual.lock().unwrap().remove(&id);
}
