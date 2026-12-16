//! Backups and exports. The frontend builds the file contents (see
//! src/data/); Rust only picks where they go, writes them and shows them in
//! the file manager.
//!
//! Backups are JSON snapshots of every note in `backups/` in the app data
//! folder (next to flow.db). One is made at launch, at most once a day, and
//! the newest KEEP are kept. Exports go to the Downloads folder and are never
//! written over.

use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

/// Backups kept; older ones are deleted after each new one.
pub const KEEP: usize = 7;
const DIR_NAME: &str = "backups";

fn backups_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(DIR_NAME))
        .map_err(|err| format!("no app data folder: {err}"))
}

fn downloads_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .download_dir()
        .map_err(|err| format!("no Downloads folder: {err}"))
}

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// `YYYY-MM-DD`.
fn is_date(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    matches!(parts.as_slice(), [y, m, d] if y.len() == 4 && m.len() == 2 && d.len() == 2
        && all_digits(y) && all_digits(m) && all_digits(d))
}

/// The day of a backup file name: `flow-YYYY-MM-DD.json` or
/// `flow-YYYY-MM-DD-HHMMSS.json`. None for any other name.
fn backup_day(name: &str) -> Option<&str> {
    let stem = name.strip_prefix("flow-")?.strip_suffix(".json")?;
    let (day, rest) = stem.split_at_checked(10)?;
    if !is_date(day) {
        return None;
    }
    match rest.strip_prefix('-') {
        None if rest.is_empty() => Some(day),
        Some(time) if time.len() == 6 && all_digits(time) => Some(day),
        _ => None,
    }
}

/// `flow-notes-YYYY-MM-DD.json` or `.csv`.
fn is_export_name(name: &str) -> bool {
    let Some(stem) = name.strip_prefix("flow-notes-") else {
        return false;
    };
    let day = stem
        .strip_suffix(".json")
        .or_else(|| stem.strip_suffix(".csv"));
    day.is_some_and(is_date)
}

/// `dir/name`, or `dir/stem (2).ext` and so on if that is taken.
fn unused_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = name.rsplit_once('.').unwrap_or((name, ""));
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}).{ext}")))
        .find(|p| !p.exists())
        .unwrap_or(first)
}

/// Writes `contents` to a temporary file and renames it into place, so a
/// crash never leaves half a file.
fn write_atomic(path: &Path, contents: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(contents.as_bytes())?;
        file.sync_all()?;
    }
    std::fs::rename(&tmp, path)
}

/// Backup files in `dir`, newest first (by name, which starts with the date).
fn backups_in(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|name| backup_day(name).is_some())
                .collect()
        })
        .unwrap_or_default();
    // "flow-2026-12-16.json" (auto) sorts after the same day's manual ones;
    // compare without the extension so times order within a day.
    names.sort_by(|a, b| b.trim_end_matches(".json").cmp(a.trim_end_matches(".json")));
    names
}

/// Deletes all but the newest `keep` backups. Best effort.
fn prune(dir: &Path, keep: usize) {
    for name in backups_in(dir).into_iter().skip(keep) {
        if let Err(err) = std::fs::remove_file(dir.join(&name)) {
            eprintln!("flow: could not delete old backup {name}: {err}");
        }
    }
}

/// Saves a backup named `name` (see `backup_day`). With `auto`, skips it when
/// that day already has a backup. Returns the file's path, or None if skipped.
#[tauri::command]
pub fn write_backup<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    contents: String,
    auto: bool,
) -> Result<Option<String>, String> {
    let day = backup_day(&name).ok_or_else(|| format!("not a backup name: {name}"))?;
    let dir = backups_dir(&app)?;
    if auto && backups_in(&dir).iter().any(|n| backup_day(n) == Some(day)) {
        return Ok(None);
    }
    let path = dir.join(&name);
    write_atomic(&path, &contents).map_err(|err| format!("{}: {err}", path.display()))?;
    prune(&dir, KEEP);
    Ok(Some(path.display().to_string()))
}

/// How many backups there are and the newest one's name.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct BackupInfo {
    count: usize,
    latest: Option<String>,
}

#[tauri::command]
pub fn backup_info<R: Runtime>(app: AppHandle<R>) -> Result<BackupInfo, String> {
    let names = backups_in(&backups_dir(&app)?);
    Ok(BackupInfo {
        count: names.len(),
        latest: names.into_iter().next(),
    })
}

/// Saves an export to the Downloads folder without replacing a file there.
/// Returns its path.
#[tauri::command]
pub fn save_export<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    contents: String,
) -> Result<String, String> {
    if !is_export_name(&name) {
        return Err(format!("not an export name: {name}"));
    }
    let dir = downloads_dir(&app)?;
    let path = unused_path(&dir, &name);
    write_atomic(&path, &contents).map_err(|err| format!("{}: {err}", path.display()))?;
    Ok(path.display().to_string())
}

/// Shows `path` in the file manager. Only files flow wrote (in the backups
/// or Downloads folder) are shown.
#[tauri::command]
pub fn reveal_path<R: Runtime>(app: AppHandle<R>, path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    let allowed = [backups_dir(&app)?, downloads_dir(&app)?];
    if !allowed
        .iter()
        .any(|dir| path.parent() == Some(dir.as_path()))
    {
        return Err("flow only shows its own exports and backups".into());
    }
    reveal(&path)
}

/// Opens the backups folder in the file manager (creating it if needed).
#[tauri::command]
pub fn open_backups<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let dir = backups_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|err| format!("{}: {err}", dir.display()))?;
    open(&dir)
}

fn run(command: &mut std::process::Command) -> Result<(), String> {
    let status = command.status().map_err(|err| err.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("{command:?} failed: {status}"))
    }
}

#[cfg(target_os = "macos")]
fn reveal(path: &Path) -> Result<(), String> {
    run(std::process::Command::new("open").arg("-R").arg(path))
}

#[cfg(target_os = "macos")]
fn open(dir: &Path) -> Result<(), String> {
    run(std::process::Command::new("open").arg(dir))
}

#[cfg(target_os = "windows")]
fn reveal(path: &Path) -> Result<(), String> {
    let mut select = std::ffi::OsString::from("/select,");
    select.push(path);
    // Explorer exits with 1 even when it worked.
    std::process::Command::new("explorer")
        .arg(select)
        .status()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

#[cfg(target_os = "windows")]
fn open(dir: &Path) -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(dir)
        .status()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn reveal(path: &Path) -> Result<(), String> {
    open(path.parent().unwrap_or(path))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn open(dir: &Path) -> Result<(), String> {
    run(std::process::Command::new("xdg-open").arg(dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_backup_names() {
        assert_eq!(backup_day("flow-2026-12-16.json"), Some("2026-12-16"));
        assert_eq!(
            backup_day("flow-2026-12-16-193000.json"),
            Some("2026-12-16")
        );
        assert_eq!(backup_day("flow-2026-12-16-1930.json"), None);
        assert_eq!(backup_day("flow-2026-12-16.db"), None);
        assert_eq!(backup_day("../flow-2026-12-16.json"), None);
        assert_eq!(backup_day("flow-20261216.json"), None);
    }

    #[test]
    fn reads_export_names() {
        assert!(is_export_name("flow-notes-2026-12-16.json"));
        assert!(is_export_name("flow-notes-2026-12-16.csv"));
        assert!(!is_export_name("flow-notes-2026-12-16.txt"));
        assert!(!is_export_name("../flow-notes-2026-12-16.csv"));
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("flow-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn never_writes_over_an_export() {
        let dir = temp_dir("export");
        let name = "flow-notes-2026-12-16.csv";
        assert_eq!(unused_path(&dir, name), dir.join(name));
        std::fs::write(dir.join(name), "a").unwrap();
        assert_eq!(
            unused_path(&dir, name),
            dir.join("flow-notes-2026-12-16 (2).csv")
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn keeps_the_newest_backups() {
        let dir = temp_dir("prune");
        for day in 1..=9 {
            std::fs::write(dir.join(format!("flow-2026-12-0{day}.json")), "[]").unwrap();
        }
        std::fs::write(dir.join("flow-2026-12-09-080000.json"), "[]").unwrap();
        std::fs::write(dir.join("notes.txt"), "keep me").unwrap();
        prune(&dir, 3);
        assert_eq!(
            backups_in(&dir),
            [
                "flow-2026-12-09-080000.json",
                "flow-2026-12-09.json",
                "flow-2026-12-08.json"
            ]
        );
        assert!(dir.join("notes.txt").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writes_atomically() {
        let dir = temp_dir("atomic");
        let path = dir.join("nested").join("flow-2026-12-16.json");
        write_atomic(&path, "[1]").unwrap();
        write_atomic(&path, "[2]").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "[2]");
        assert!(!path.with_extension("tmp").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
