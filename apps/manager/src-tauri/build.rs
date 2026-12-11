fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "minimize_preview",
        "load_preferences",
        "save_preferences",
        "scan_games",
        "pick_folder",
        "add_game",
        "remove_game",
        "product_statuses",
        "load_catalog",
        "refresh_catalog",
        "load_channel",
        "refresh_channel",
        "start_job",
        "cancel_job",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("could not build the Tauri preview permissions");
}
