use spoken_game_discovery::{resolve, scan, Source};
use std::{fs, path::Path};
use tempfile::tempdir;

fn flavor(root: &Path, name: &str) -> std::path::PathBuf {
    let root = root.join(name);
    fs::create_dir_all(root.join("interface/addons")).unwrap();
    root
}

#[test]
fn resolves_supported_flavors_and_reads_their_metadata() {
    let temp = tempdir().unwrap();
    let forever = flavor(temp.path(), "_Forever_");
    let era = flavor(temp.path(), "_classic_era_");
    flavor(temp.path(), "_retail_");
    fs::create_dir_all(temp.path().join("_anniversary_")).unwrap();
    fs::write(forever.join(".flavor.info"), "enUS\nwow_special\n").unwrap();
    fs::write(
        temp.path().join(".build.info"),
        "\u{feff}Product!STRING:0|Version!STRING:0\nwow_classic_era|1.15.0\nwow_special|1.60.0\n",
    )
    .unwrap();

    let games = resolve(temp.path(), Source::Auto);
    assert_eq!(games.len(), 2);
    assert_eq!(games[0].root, forever);
    assert_eq!(games[0].flavor, "forever");
    assert_eq!(games[0].product, "wow_special");
    assert_eq!(games[0].game_version.as_deref(), Some("1.60.0"));
    assert_eq!(games[1].root, era);
    assert_eq!(games[1].game_version.as_deref(), Some("1.15.0"));

    let wire = serde_json::to_value(&games[0]).unwrap();
    assert_eq!(wire["source"], "auto");
    assert_eq!(wire["flavorFolder"], "_Forever_");
    assert_eq!(
        wire["addOnsPath"],
        forever.join("interface").join("addons").to_str().unwrap()
    );
    assert_eq!(wire["gameVersion"], "1.60.0");

    let picked = resolve(&forever.join("interface/addons"), Source::Manual);
    assert_eq!(picked.len(), 1);
    assert_eq!(picked[0].id, games[0].id);
    assert_eq!(picked[0].source, Source::Manual);
    assert!(resolve(&temp.path().join("_retail_"), Source::Manual).is_empty());
    assert!(resolve(&temp.path().join("missing"), Source::Manual).is_empty());
}

#[cfg(target_os = "linux")]
#[test]
fn finds_wine_and_plain_linux_installs_once_each() {
    let temp = tempdir().unwrap();
    let direct = flavor(&temp.path().join("Games/World of Warcraft"), "_forever_");
    let wine = flavor(
        &temp
            .path()
            .join("Games/battlenet/drive_c/Program Files (x86)/World of Warcraft"),
        "_anniversary_",
    );
    let games = scan(temp.path(), &[wine.clone()]);
    for expected in [direct, wine] {
        let found: Vec<_> = games.iter().filter(|game| game.root == expected).collect();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].source, Source::Auto);
    }
}

#[test]
fn probing_does_not_create_an_addons_directory() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("_forever_");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("Wow.exe"), []).unwrap();
    let games = resolve(&root, Source::Manual);
    assert_eq!(games.len(), 1);
    let add_ons = root.join("Interface/AddOns");
    assert_eq!(games[0].add_ons_path, add_ons);
    assert!(!add_ons.exists());
}
