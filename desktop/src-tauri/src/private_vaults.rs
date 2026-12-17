// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T67); living-docs-exempt — described in the plan
//! The vaults file of the private app.
//!
//! The private app and the engine app read the same kind of file (`vaults.yaml`, one list of folders). Until now the private app read the engine's file
//! (`~/.config/memorygrid/vaults.yaml`, which the engine app creates: two small sample folders) for the screens that go through `mg memory`, while its map and
//! its search read the MemoryGrid folder directly. That is why "Gần đây" and "Sự thật" showed other notes than the map (the owner's first screenshots).
//!
//! Now the private app has a file of its own, `~/.config/memorygrid/private/vaults.yaml`, made on first start with one vault: the MemoryGrid folder.
//! The engine's file is never opened for writing by this module. A person who set `MG_MEMORY_VAULTS_FILE` themselves keeps their choice.
use std::path::{Path, PathBuf};

/// The name of the environment variable `mg` reads for the place of the vaults file (`scripts/memory-core/vault-config.mjs`).
const ENV: &str = "MG_MEMORY_VAULTS_FILE";

/// `<config>/memorygrid/private/vaults.yaml`, where `<config>` is `$XDG_CONFIG_HOME` or `$HOME/.config` (the same rule `mg` uses for its own file).
pub fn file_in(xdg_config_home: Option<&str>, home: &str) -> PathBuf {
    let base = match xdg_config_home {
        Some(x) if !x.is_empty() => PathBuf::from(x),
        _ => PathBuf::from(home).join(".config"),
    };
    base.join("memorygrid").join("private").join("vaults.yaml")
}

/// The file: one writable vault named `notes` for `root` (the name the shared service gives the same folder, so a hit named `notes/x.md` is read from it), with vectors off (`semantic: off`): the screens that read this file need file lists, not vectors, and the private search has
/// its own path. Measured on the real folder: 8.362 files, the first keyword index takes 46 s, and embedding that many notes would load the machine for a long time without anyone asking.
/// The path is written as a JSON string, which YAML reads as it is (no quoting trouble with spaces or colons).
pub fn text_for(root: &Path) -> String {
    let quoted = serde_json::to_string(&root.to_string_lossy()).unwrap_or_else(|_| "\"\"".to_string());
    format!("# The folders the private MemoryGrid app reads. Edit it by hand, or from the app (Trạng thái), or with: mg memory vaults\nvaults:\n  - name: notes\n    path: {quoted}\n    mode: read-write\n    semantic: off\n")
}

/// What this app wrote before plan 261217-one-search, when the vault was named `MemoryGrid`: kept to recognise a file nobody edited.
fn legacy_text_for(root: &Path) -> String {
    text_for(root).replace("name: notes", "name: MemoryGrid")
}

/// Writes the file when it is not there yet. Returns whether it was written. An existing file is never touched, whatever it holds, with one exception: a file that is exactly what an older
/// version of this app wrote (the vault named `MemoryGrid`) is rewritten with the new name, so that the vault carries the name the shared service gives the same folder.
pub fn ensure(file: &Path, root: &Path) -> std::io::Result<bool> {
    if file.exists() {
        if std::fs::read_to_string(file).is_ok_and(|text| text == legacy_text_for(root)) {
            std::fs::write(file, text_for(root))?;
            return Ok(true);
        }
        return Ok(false);
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    // create_new: if another start of the app wrote it between the check and now, ours is dropped instead of overwriting theirs.
    use std::io::Write;
    match std::fs::OpenOptions::new().write(true).create_new(true).open(file) {
        Ok(mut f) => {
            f.write_all(text_for(root).as_bytes())?;
            Ok(true)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e),
    }
}

/// Private app, at start: make the file and point every `mg` the app starts at it. Does nothing when `MG_MEMORY_VAULTS_FILE` is already set.
pub fn apply_env(root: &Path) -> bool {
    if std::env::var_os(ENV).is_some() {
        return false;
    }
    let Ok(home) = std::env::var("HOME") else { return false };
    let file = file_in(std::env::var("XDG_CONFIG_HOME").ok().as_deref(), &home);
    match ensure(&file, root) {
        Ok(_) => {
            std::env::set_var(ENV, &file);
            true
        }
        Err(e) => {
            eprintln!("[private_vaults] cannot prepare {}: {e}; the screens keep reading the default vaults file", file.display());
            false
        }
    }
}

/// Builds (or brings up to date) the keyword index of the private vaults in the background, with no time limit. Measured on the real folder (8.362 files): the first build takes 46 s, longer than
/// the 30 s a screen waits for `mg`; without this the first open of "Sự thật" or "Chăm sóc" would be killed at 30 s, again at the next try, and never succeed.
pub fn prewarm(root: &Path) {
    let root = root.to_path_buf();
    std::thread::spawn(move || {
        let code = code_root(&root);
        let mut command = crate::mcp_bridge::create_node_command(&code);
        command.env("NODE_NO_WARNINGS", "1").arg(code.join("scripts/mg-cli/mg.mjs")).args(["memory", "reindex", "--json"]);
        command.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        if let Err(e) = command.status() {
            eprintln!("[private_vaults] the background index did not start: {e}");
        }
    });
}

/// The folder whose `scripts/mg-cli/mg.mjs` the private app runs, when the person has chosen another one than the notes folder: the first line of
/// `<config>/memorygrid/private/code-root`. Used to try a branch that is not merged yet; deleting that file puts everything back. Only a folder that has `mg` in it counts;
/// anything else (no file, an empty line, a folder that is gone) answers `root`, so a stale file cannot break the app. The notes are never read from this folder, only the commands.
pub fn pick_code_root(text: Option<&str>, root: &Path) -> PathBuf {
    if let Some(first) = text.and_then(|t| t.lines().next()) {
        let chosen = PathBuf::from(first.trim());
        if !first.trim().is_empty() && chosen.join("scripts/mg-cli/mg.mjs").is_file() {
            return chosen;
        }
    }
    root.to_path_buf()
}

/// `pick_code_root` for the file on this machine. The engine app and the tests never read it.
pub fn code_root(root: &Path) -> PathBuf {
    if cfg!(test) || crate::mcp_bridge::ENGINE_EDITION {
        return root.to_path_buf();
    }
    let Ok(home) = std::env::var("HOME") else { return root.to_path_buf() };
    let file = file_in(std::env::var("XDG_CONFIG_HOME").ok().as_deref(), &home).with_file_name("code-root");
    pick_code_root(std::fs::read_to_string(file).ok().as_deref(), root)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mg-private-vaults-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_file_is_the_private_one_and_never_the_engines() {
        let file = file_in(None, "/Users/a");
        assert_eq!(file, PathBuf::from("/Users/a/.config/memorygrid/private/vaults.yaml"));
        assert_ne!(file, PathBuf::from("/Users/a/.config/memorygrid/vaults.yaml"));
        assert_eq!(file_in(Some("/x/cfg"), "/Users/a"), PathBuf::from("/x/cfg/memorygrid/private/vaults.yaml"));
        assert_eq!(file_in(Some(""), "/Users/a"), file, "an empty XDG_CONFIG_HOME is the same as none");
    }

    #[test]
    fn the_text_names_the_memorygrid_folder_even_with_spaces_and_quotes() {
        let text = text_for(Path::new("/Users/a b/My \"Grid\""));
        assert!(text.contains("name: notes"));
        assert!(text.contains("path: \"/Users/a b/My \\\"Grid\\\"\""), "{text}");
        assert!(text.contains("mode: read-write"));
        assert!(text.contains("semantic: off"), "no vectors are built for the private folder unless the person turns them on");
    }

    #[test]
    fn a_first_start_writes_the_file_and_a_second_start_leaves_what_is_there() {
        let dir = scratch("ensure");
        let file = dir.join("cfg").join("memorygrid").join("private").join("vaults.yaml");
        assert!(ensure(&file, Path::new("/mg")).unwrap());
        assert!(std::fs::read_to_string(&file).unwrap().contains("/mg"));
        std::fs::write(&file, "vaults:\n  - name: mine\n    path: /elsewhere\n").unwrap();
        assert!(!ensure(&file, Path::new("/mg")).unwrap(), "an existing file is not written again");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "vaults:\n  - name: mine\n    path: /elsewhere\n", "and not changed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // plan-exempt — plans/261217-one-search/plan.md (Phase 1, T1): the private vault is named like the service's vault `notes` (same folder), so a hit named `notes/x.md` is read from this vault's folder.
    #[test]
    fn a_file_the_app_wrote_under_the_old_name_is_renamed_and_one_the_person_edited_is_left_alone() {
        let dir = scratch("migrate");
        let file = dir.join("vaults.yaml");
        let root = Path::new("/mg");
        std::fs::write(&file, legacy_text_for(root)).unwrap();
        assert!(ensure(&file, root).unwrap(), "the unedited old file is rewritten");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), text_for(root));
        assert!(!ensure(&file, root).unwrap(), "and then it is left alone");
        let edited = format!("{}# my note\n", legacy_text_for(root));
        std::fs::write(&file, &edited).unwrap();
        assert!(!ensure(&file, root).unwrap());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), edited, "an old file the person changed is not touched");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_recorded_code_folder_counts_only_when_it_has_mg_in_it() {
        let dir = scratch("code");
        let with_mg = dir.join("branch");
        std::fs::create_dir_all(with_mg.join("scripts/mg-cli")).unwrap();
        std::fs::write(with_mg.join("scripts/mg-cli/mg.mjs"), "").unwrap();
        let root = Path::new("/notes");
        let text = format!("{}\n", with_mg.display());
        assert_eq!(pick_code_root(Some(&text), root), with_mg);
        assert_eq!(pick_code_root(Some(&format!("  {}  \nignored second line", with_mg.display())), root), with_mg, "spaces and later lines do not matter");
        assert_eq!(pick_code_root(None, root), root, "no file: the notes folder, as before");
        assert_eq!(pick_code_root(Some(""), root), root);
        assert_eq!(pick_code_root(Some("\n"), root), root);
        assert_eq!(pick_code_root(Some("/no/such/folder"), root), root, "a folder that is gone cannot break the app");
        assert_eq!(pick_code_root(Some(&dir.display().to_string()), root), root, "a folder without mg in it is not a code folder");
        assert_eq!(code_root(root), root, "the tests never read the file of this machine");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
