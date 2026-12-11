fn main() {
    let manifest =
        tauri_build::AppManifest::new().commands(&["set_preview_tray", "minimize_preview"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("could not build the Tauri preview permissions");
}
