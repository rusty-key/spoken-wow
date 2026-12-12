use crate::{set_preview_tray, storage, TRAY_ID};
use serde::Serialize;
use serde_json::{Map, Value};
use std::path::PathBuf;
use tauri::{AppHandle, State};

pub struct Preferences {
    directory: PathBuf,
}

impl Preferences {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory }
    }

    fn file(&self) -> PathBuf {
        self.directory.join("settings.json")
    }

    pub fn settings(&self) -> Result<Map<String, Value>, String> {
        storage::read(&self.file())
    }

    pub fn directory(&self) -> &std::path::Path {
        &self.directory
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedPreferences {
    data_path: PathBuf,
    settings: Map<String, Value>,
}

fn tray_enabled(settings: &Map<String, Value>) -> bool {
    settings.get("minimizeToTray").and_then(Value::as_bool) == Some(true)
}

#[tauri::command]
pub fn load_preferences(
    app: AppHandle,
    preferences: State<'_, Preferences>,
) -> Result<SavedPreferences, String> {
    let mut settings: Map<String, Value> = storage::read(&preferences.file())?;
    settings.remove("proxy");
    if let Err(error) = set_preview_tray(&app, tray_enabled(&settings)) {
        eprintln!("Could not restore the preview tray: {error}");
    }
    Ok(SavedPreferences {
        data_path: preferences.directory.clone(),
        settings,
    })
}

#[tauri::command]
pub fn save_preferences(
    app: AppHandle,
    preferences: State<'_, Preferences>,
    mut settings: Map<String, Value>,
) -> Result<(), String> {
    settings.remove("proxy");
    let enabled = tray_enabled(&settings);
    let was_enabled = app.tray_by_id(TRAY_ID).is_some();

    if enabled {
        set_preview_tray(&app, true)?;
    }
    if let Err(error) = storage::write(&preferences.file(), &settings) {
        if enabled && !was_enabled {
            app.remove_tray_by_id(TRAY_ID);
        }
        return Err(error);
    }
    if !enabled && was_enabled {
        app.remove_tray_by_id(TRAY_ID);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::benchmark::{measure, timed};
    use serde_json::json;

    #[test]
    #[ignore = "performance benchmark"]
    fn benchmark_preference_persistence() {
        let directory = tempfile::tempdir().unwrap();
        let preferences = Preferences::new(directory.path().to_path_buf());
        let settings = json!({
            "language": "esMX",
            "selectedGameId": "forever",
            "minimizeToTray": true,
            "includePrereleases": false
        });
        let settings = settings.as_object().unwrap();
        measure("Write and reload the preview settings file", || {
            let (elapsed, loaded) = timed(|| {
                storage::write(&preferences.file(), settings).unwrap();
                storage::read::<Map<String, Value>>(&preferences.file()).unwrap()
            });
            assert_eq!(&loaded, settings);
            assert!(tray_enabled(&loaded));
            elapsed
        });
    }
}
