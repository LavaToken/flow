//! Launch at login, through tauri-plugin-autostart. The OS login item is the
//! source of truth, so nothing about it is stored in settings.json.
//!
//! It is on by default: the first launch turns it on once and leaves a marker
//! file. After that flow never turns it on by itself, so a user who turned it
//! off (in Settings or in System Settings) keeps it off.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_autostart::ManagerExt;

/// Passed to flow when the OS starts it at login: start in the background
/// (tray and hotkey only) instead of opening the main window.
pub const AUTOSTART_ARG: &str = "--autostart";

/// Marker in the app config dir: the default was applied or the user chose.
const DECIDED_FILE: &str = "launch-at-login-decided";

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_autostart::Builder::new()
        .arg(AUTOSTART_ARG)
        .macos_launcher(tauri_plugin_autostart::MacosLauncher::LaunchAgent)
        .build()
}

/// True when this process was started at login.
pub fn started_at_login() -> bool {
    std::env::args().any(|arg| arg == AUTOSTART_ARG)
}

fn marker<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(DECIDED_FILE))
}

fn mark_decided(path: &Path) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, "")
}

/// Whether startup should turn launch at login on. Debug builds never do, so
/// `tauri dev` doesn't register a dev binary (which needs the Vite server) as
/// a login item.
fn should_apply_default(decided: bool, debug_build: bool) -> bool {
    !decided && !debug_build
}

/// Turns launch at login on, the first time flow runs. Logs and carries on if
/// it fails; the next launch tries again.
pub fn apply_default<R: Runtime>(app: &AppHandle<R>) {
    let Some(path) = marker(app) else { return };
    if !should_apply_default(path.exists(), cfg!(debug_assertions)) {
        return;
    }
    if let Err(err) = app.autolaunch().enable() {
        eprintln!("flow: could not turn on launch at login: {err}");
        return;
    }
    if let Err(err) = mark_decided(&path) {
        eprintln!("flow: could not write {}: {err}", path.display());
    }
}

#[tauri::command]
pub fn launch_at_login<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|err| err.to_string())
}

#[tauri::command]
pub fn set_launch_at_login<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<(), String> {
    let autolaunch = app.autolaunch();
    let result = if enabled {
        autolaunch.enable()
    } else {
        autolaunch.disable()
    };
    result.map_err(|err| format!("could not change launch at login: {err}"))?;
    // The user chose: never apply the default over it.
    if let Some(path) = marker(&app)
        && let Err(err) = mark_decided(&path)
    {
        eprintln!("flow: could not write {}: {err}", path.display());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_applies_once_and_only_in_release_builds() {
        assert!(should_apply_default(false, false));
        assert!(!should_apply_default(true, false));
        assert!(!should_apply_default(false, true));
    }

    #[test]
    fn marks_decided() {
        let dir = std::env::temp_dir().join(format!("flow-login-{}", std::process::id()));
        let path = dir.join("nested").join(DECIDED_FILE);
        assert!(!path.exists());
        mark_decided(&path).unwrap();
        assert!(path.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
