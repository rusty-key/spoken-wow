#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod archive;
mod catalog;
mod channel;
mod games;
mod jobs;
mod packs;
mod preferences;
mod product;
mod status;
mod storage;
mod transaction;
mod version;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder};

const TRAY_ID: &str = "manager-preview";

fn show_preview(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(
        app,
        "show-preview",
        "Show Spoken Manager",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit-preview", "Quit Preview", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Spoken Manager Tauri Preview")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show-preview" => show_preview(app),
            "quit-preview" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_preview(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn set_preview_tray(app: &AppHandle, enabled: bool) -> Result<(), String> {
    match (enabled, app.tray_by_id(TRAY_ID).is_some()) {
        (true, false) => create_tray(app).map_err(|error| error.to_string()),
        (false, true) => {
            app.remove_tray_by_id(TRAY_ID);
            Ok(())
        }
        _ => Ok(()),
    }
}

#[tauri::command]
fn minimize_preview(window: WebviewWindow) -> Result<(), String> {
    let result = if window.app_handle().tray_by_id(TRAY_ID).is_some() {
        window.hide()
    } else {
        window.minimize()
    };
    result.map_err(|error| error.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_preview(app)
        }))
        .setup(|app| {
            app.manage(preferences::Preferences::new(app.path().app_config_dir()?));
            app.manage(catalog::ReleaseCatalog::new(app.path().app_config_dir()?));
            app.manage(channel::Channel::new(app.path().app_config_dir()?));
            app.manage(jobs::Jobs::default());
            app.manage(games::Folders::new(
                app.path().app_config_dir()?.join("game-folders.json"),
            ));
            let config = app
                .config()
                .app
                .windows
                .first()
                .ok_or("missing preview window configuration")?;
            let builder = WebviewWindowBuilder::from_config(app, config)?
                .on_navigation(|url| {
                    matches!(
                        (url.scheme(), url.host_str()),
                        ("tauri", Some("localhost")) | ("http", Some("tauri.localhost"))
                    )
                })
                .on_new_window(|_, _| NewWindowResponse::Deny);
            #[cfg(not(target_os = "macos"))]
            let builder = builder.decorations(false);
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(14.0, 8.0));
            builder.build()?.show()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            minimize_preview,
            preferences::load_preferences,
            preferences::save_preferences,
            games::scan_games,
            games::pick_folder,
            games::add_game,
            games::remove_game,
            status::product_statuses,
            catalog::load_catalog,
            catalog::refresh_catalog,
            channel::load_channel,
            channel::refresh_channel,
            jobs::start_job,
            jobs::cancel_job
        ])
        .run(tauri::generate_context!())
        .expect("could not run the Spoken Manager Tauri preview");
}

#[cfg(test)]
mod benchmark;
