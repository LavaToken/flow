//! `settings.json` in the app's config folder (next to flow.db). The frontend
//! validates its contents; Rust only finds, reads and creates the file.

use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

pub const FILE_NAME: &str = "settings.json";

pub fn path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    match app.path().app_config_dir() {
        Ok(dir) => Some(dir.join(FILE_NAME)),
        Err(err) => {
            eprintln!("flow: no app config dir: {err}");
            None
        }
    }
}

/// The file's text, or None when it doesn't exist or can't be read.
pub fn read(path: &Path) -> Option<String> {
    match std::fs::read_to_string(path) {
        Ok(text) => Some(text),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
        Err(err) => {
            eprintln!("flow: could not read {}: {err}", path.display());
            None
        }
    }
}

/// Writes `contents` only if no settings file exists yet, so a file the
/// user has edited is never overwritten.
fn create_new(path: &Path, contents: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(contents.as_bytes())?;
    file.sync_all()
}

/// Creates settings.json (first run). Fails if the file already exists.
#[tauri::command]
pub fn create_settings<R: Runtime>(app: AppHandle<R>, contents: String) -> Result<(), String> {
    let path = path(&app).ok_or("no app config dir")?;
    create_new(&path, &contents).map_err(|err| format!("{}: {err}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_once_and_never_overwrites() {
        let dir = std::env::temp_dir().join(format!("flow-settings-{}", std::process::id()));
        let file = dir.join("nested").join(FILE_NAME);
        assert_eq!(read(&file), None);

        create_new(&file, "{\"a\":1}").unwrap();
        assert_eq!(read(&file).as_deref(), Some("{\"a\":1}"));

        assert!(create_new(&file, "{}").is_err());
        assert_eq!(read(&file).as_deref(), Some("{\"a\":1}"));

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
