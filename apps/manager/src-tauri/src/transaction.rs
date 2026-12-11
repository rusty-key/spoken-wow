use crate::{
    product::Product,
    status::{linked, safe_folder},
    storage,
};
use serde::{Deserialize, Serialize};
use spoken_game_discovery::GameInstall;
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, ErrorKind},
    path::{Path, PathBuf},
};
use tempfile::TempDir;
use tokio_util::sync::CancellationToken;

#[derive(Clone, Debug, Eq, Hash, PartialEq, Deserialize, Serialize)]
pub enum Slot {
    Addon(String),
    Pack(String),
    Receipt(String),
}

impl Slot {
    fn validate(&self) -> bool {
        match self {
            Self::Addon(folder) | Self::Pack(folder) => safe_folder(folder),
            Self::Receipt(id) => Product::from_id(id.clone()).is_some(),
        }
    }

    fn relative(&self) -> PathBuf {
        match self {
            Self::Addon(folder) => Path::new("addons").join(folder),
            Self::Pack(folder) => Path::new("packs").join(format!("{folder}.json")),
            Self::Receipt(id) => Path::new("receipts").join(format!("{id}.json")),
        }
    }

    fn target(&self, add_ons: &Path) -> PathBuf {
        match self {
            Self::Addon(name) => add_ons.join(name),
            Self::Pack(_) => add_ons.join(".spoken-manager").join(self.relative()),
            Self::Receipt(_) => add_ons.join(".spoken-manager/tauri").join(self.relative()),
        }
    }

    pub fn checked_target(&self, add_ons: &Path) -> Result<PathBuf, String> {
        if !self.validate() {
            return Err("The job contains an invalid folder name.".into());
        }
        let target = self.target(add_ons);
        for dir in target.ancestors().skip(1).take_while(|p| *p != add_ons) {
            check_path(dir, true)?;
        }
        check_path(&target, matches!(self, Self::Addon(_)))?;
        Ok(target)
    }
}

fn check_path(path: &Path, directory: bool) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(meta)
            if linked(path) == Some(false)
                && (if directory {
                    meta.is_dir()
                } else {
                    meta.is_file()
                }) =>
        {
            Ok(true)
        }
        Ok(_) => Err(format!(
            "{} is a link or has an unexpected type. Choose an ordinary folder.",
            path.display()
        )),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("Could not inspect {}: {e}", path.display())),
    }
}

fn create_dir(path: &Path) -> Result<(), String> {
    if !check_path(path, true)? {
        fs::create_dir(path).map_err(|e| format!("Could not create {}: {e}", path.display()))?;
    }
    Ok(())
}

fn journal_path(add_ons: &Path) -> PathBuf {
    add_ons.join(".spoken-manager/tauri/journal.json")
}

#[derive(Deserialize, Serialize)]
struct Move {
    slot: Slot,
    had_old: bool,
    put_new: bool,
}

#[derive(Deserialize, Serialize)]
struct Journal {
    workspace: String,
    moves: Vec<Move>,
}

pub struct Workspace {
    add_ons: PathBuf,
    temporary: TempDir,
}

pub fn cancelled(token: &CancellationToken) -> Result<(), String> {
    if token.is_cancelled() {
        Err("Cancelled.".into())
    } else {
        Ok(())
    }
}

impl Workspace {
    pub fn open(game: &GameInstall) -> Result<Self, String> {
        if !game.writable {
            return Err("The game folder is read-only.".into());
        }
        let add_ons = &game.add_ons_path;
        let interface = add_ons
            .parent()
            .ok_or("The game folder has no Interface directory.")?;
        create_dir(interface)?;
        create_dir(add_ons)?;
        let work = add_ons.join(".spoken-manager");
        create_dir(&work)?;
        let legacy_staging = work.join("staging");
        if check_path(&legacy_staging, true)?
            && check_path(&legacy_staging.join("journal.json"), false)?
        {
            return Err("Open the Electron Manager to recover its interrupted install before making changes here.".into());
        }
        let preview = work.join("tauri");
        create_dir(&preview)?;
        recover(add_ons)?;
        let temporary = tempfile::Builder::new()
            .prefix("job-")
            .tempdir_in(&preview)
            .map_err(|e| e.to_string())?;
        Ok(Self {
            add_ons: add_ons.clone(),
            temporary,
        })
    }

    pub fn staged(&self, slot: &Slot) -> PathBuf {
        self.temporary.path().join("new").join(slot.relative())
    }

    pub fn staged_addons(&self) -> PathBuf {
        self.temporary.path().join("new/addons")
    }

    pub fn add_ons(&self) -> &Path {
        &self.add_ons
    }

    pub fn commit(
        self,
        changes: Vec<(Slot, bool)>,
        token: &CancellationToken,
    ) -> Result<(), String> {
        cancelled(token)?;
        let add_ons = self.add_ons;
        let interface = add_ons
            .parent()
            .ok_or("The game folder has no Interface directory.")?;
        for directory in [
            interface,
            add_ons.as_path(),
            &add_ons.join(".spoken-manager"),
            &add_ons.join(".spoken-manager/tauri"),
        ] {
            if !check_path(directory, true)? {
                return Err("The game folder changed while the job was running.".into());
            }
        }
        let root = self.temporary.path();
        let mut moves = Vec::new();
        let mut unique = HashSet::new();
        for (slot, put_new) in changes {
            if !unique.insert(slot.clone()) {
                return Err("The installation planned the same path twice.".into());
            }
            let target = slot.checked_target(&add_ons)?;
            let is_addon = matches!(slot, Slot::Addon(_));
            let had_old = check_path(&target, is_addon)?;
            if put_new && !check_path(&root.join("new").join(slot.relative()), is_addon)? {
                return Err("A staged installation file is missing.".into());
            }
            if had_old || put_new {
                moves.push(Move {
                    slot,
                    had_old,
                    put_new,
                });
            }
        }
        if moves.is_empty() {
            return Ok(());
        }
        let workspace = root
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("Invalid job folder.")?;
        let journal = Journal {
            workspace: workspace.into(),
            moves,
        };
        let path = journal_path(&add_ons);
        storage::write(&path, &journal)?;
        let root = self.temporary.keep();
        let result = save_dir(path.parent().unwrap())
            .map_err(|e| e.to_string())
            .and_then(|_| apply(&add_ons, &root, &journal, token))
            .and_then(|_| clear_journal(&path));
        if let Err(error) = result {
            recover(&add_ons)
                .map_err(|recover| format!("{error} Rollback needs attention: {recover}"))?;
            return Err(error);
        }
        if root.join("old").exists() {
            eprintln!(
                "Previous installation backed up at {}",
                root.join("old").display()
            );
        }
        Ok(())
    }
}

fn save_dir(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn rename(from: &Path, to: &Path) -> Result<(), String> {
    fs::rename(from, to)
        .and_then(|_| {
            save_dir(from.parent().unwrap())?;
            save_dir(to.parent().unwrap())
        })
        .map_err(|e| format!("Could not move {} to {}: {e}", from.display(), to.display()))
}

fn clear_journal(path: &Path) -> Result<(), String> {
    fs::remove_file(path).map_err(|e| e.to_string())?;
    if let Err(error) = save_dir(path.parent().unwrap()) {
        eprintln!("Could not sync the Manager journal directory: {error}");
    }
    Ok(())
}

fn apply(
    add_ons: &Path,
    root: &Path,
    journal: &Journal,
    token: &CancellationToken,
) -> Result<(), String> {
    for step in &journal.moves {
        cancelled(token)?;
        let target = step.slot.checked_target(add_ons)?;
        let relative = step.slot.relative();
        if step.had_old {
            let backup = root.join("old").join(&relative);
            fs::create_dir_all(backup.parent().unwrap()).map_err(|e| e.to_string())?;
            rename(&target, &backup)?;
        }
        if step.put_new {
            let parent = target.parent().unwrap();
            create_dir(parent)?;
            rename(&root.join("new").join(relative), &target)?;
        }
    }
    cancelled(token)
}

fn recover(add_ons: &Path) -> Result<(), String> {
    let path = journal_path(add_ons);
    if !check_path(&path, false)? {
        return Ok(());
    }
    let journal: Option<Journal> = storage::read(&path)?;
    let journal = journal.ok_or("The pending installation journal is empty.")?;
    if !journal.workspace.starts_with("job-")
        || !journal
            .workspace
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("The pending installation journal names an invalid job folder.".into());
    }
    let root = path.parent().unwrap().join(&journal.workspace);
    if !check_path(&root, true)? {
        return Err("The pending installation backup is missing.".into());
    }
    for tree in ["new", "old"] {
        let tree = root.join(tree);
        check_path(&tree, true)?;
        for group in ["addons", "packs", "receipts"] {
            check_path(&tree.join(group), true)?;
        }
    }
    for step in journal.moves.iter().rev() {
        let target = step.slot.checked_target(add_ons)?;
        let name = step.slot.relative();
        let saved = root.join("old").join(&name);
        let staged = root.join("new").join(name);
        let is_addon = matches!(step.slot, Slot::Addon(_));
        let has_backup = check_path(&saved, is_addon)?;
        let has_target = check_path(&target, is_addon)?;
        // A placed file has no staged copy. Move it back first so recovery can resume after another interruption.
        if step.put_new
            && has_target
            && (has_backup || !step.had_old)
            && !check_path(&staged, is_addon)?
        {
            rename(&target, &staged)?;
        }
        if has_backup {
            if check_path(&target, is_addon)? {
                return Err(format!(
                    "The target {} changed during recovery.",
                    target.display()
                ));
            }
            rename(&saved, &target)?;
        } else if step.had_old && !has_target {
            return Err(format!(
                "The original {} is missing. The journal was kept.",
                target.display()
            ));
        }
    }
    clear_journal(&path)?;
    fs::remove_dir_all(&root)
        .map_err(|e| format!("Could not clean recovered job {}: {e}", root.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use spoken_game_discovery::{resolve, Source};

    #[test]
    fn restores_an_interrupted_swap_and_keeps_a_successful_backup() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path().join("_forever_");
        fs::create_dir_all(root.join("Interface/AddOns/Spoken")).unwrap();
        let game = resolve(&root, Source::Manual).pop().unwrap();
        let slot = Slot::Addon("Spoken".into());
        let installed = game.add_ons_path.join("Spoken/version");
        fs::write(&installed, "before").unwrap();
        let work = Workspace::open(&game).unwrap();
        let staging = work.staged(&slot);
        fs::create_dir_all(&staging).unwrap();
        fs::write(staging.join("version"), "after").unwrap();
        let stage = work.temporary.keep();
        let journal = Journal {
            workspace: stage.file_name().unwrap().to_str().unwrap().into(),
            moves: vec![Move {
                slot: slot.clone(),
                had_old: true,
                put_new: true,
            }],
        };
        storage::write(&journal_path(&game.add_ons_path), &journal).unwrap();
        apply(
            &game.add_ons_path,
            &stage,
            &journal,
            &CancellationToken::new(),
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&installed).unwrap(), "after");
        let work = Workspace::open(&game).unwrap();
        assert_eq!(fs::read_to_string(&installed).unwrap(), "before");
        let backup = work.temporary.path().join("old/addons/Spoken/version");
        work.commit(vec![(slot, false)], &CancellationToken::new())
            .unwrap();
        assert!(!installed.exists());
        assert_eq!(fs::read_to_string(backup).unwrap(), "before");
    }
}
