//! The quick-capture window: a small, frameless, always-on-top input that is
//! created hidden at startup (see `tauri.conf.json`) so showing it is instant.

use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Window label, as declared in `tauri.conf.json`.
pub const WINDOW_LABEL: &str = "capture";

/// Default global shortcut. The user can pick another in settings (see hotkey.rs).
pub const DEFAULT_SHORTCUT: &str = "CmdOrCtrl+Shift+Space";

/// Event the frontend listens for to focus the input after the window is shown.
pub const SHOWN_EVENT: &str = "capture://shown";

pub fn show<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    window.center()?;
    window.show()?;
    window.set_focus()?;
    window.emit(SHOWN_EVENT, ())?;
    Ok(())
}

pub fn hide<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    window.hide()?;

    // On macOS, hiding a window leaves our app active. Hiding the app hands
    // focus back to whatever the user was typing in, unless another of our
    // windows is open and should stay put.
    #[cfg(target_os = "macos")]
    {
        let other_visible = app
            .webview_windows()
            .values()
            .any(|w| w.label() != WINDOW_LABEL && w.is_visible().unwrap_or(false));
        if !other_visible {
            app.hide()?;
        }
    }
    Ok(())
}

pub fn toggle<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    if window.is_visible()? && window.is_focused()? {
        hide(app)
    } else {
        show(app)
    }
}

/// Called by the frontend after a save (Enter) or a dismiss (Escape).
#[tauri::command]
pub fn hide_capture<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    hide(&app).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(desktop)]
    #[test]
    fn default_shortcut_parses() {
        use std::str::FromStr;
        tauri_plugin_global_shortcut::Shortcut::from_str(DEFAULT_SHORTCUT)
            .expect("default shortcut is valid");
    }
}
