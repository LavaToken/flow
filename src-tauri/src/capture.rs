//! The quick-capture window: a small, frameless, always-on-top input that is
//! created hidden at startup (see `tauri.conf.json`) so showing it is instant.

use tauri::{AppHandle, Emitter, Manager, Runtime, Window, WindowEvent};

/// Window label, as declared in `tauri.conf.json`.
pub const WINDOW_LABEL: &str = "capture";

/// Default global shortcut. The user can pick another in settings (see hotkey.rs).
pub const DEFAULT_SHORTCUT: &str = "CmdOrCtrl+Shift+Space";

/// Event the frontend listens for to focus the input after the window is shown.
pub const SHOWN_EVENT: &str = "capture://shown";

/// Corner radius of the capture bar: half its height (see `tauri.conf.json`), a capsule.
pub const CORNER_RADIUS: f64 = 30.0;

/// Clips the whole capture window, frame included, to the capsule. macOS 26 draws
/// an edge and its own rounded-rectangle corners around borderless transparent
/// windows; without this they show around the glass.
#[cfg(target_os = "macos")]
pub fn round_corners<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    use objc2_app_kit::NSWindow;

    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    let ptr = window.ns_window()?.cast::<NSWindow>();
    // SAFETY: Tauri returns this window's live NSWindow. Call only from setup,
    // which runs on the main thread, where AppKit objects may be used.
    let Some(ns_window) = (unsafe { ptr.as_ref() }) else {
        return Ok(());
    };
    if let Some(content) = ns_window.contentView() {
        // The frame view holds the content and draws the window's own edge.
        let frame = unsafe { content.superview() }.unwrap_or(content);
        frame.setWantsLayer(true);
        if let Some(layer) = frame.layer() {
            layer.setCornerRadius(CORNER_RADIUS);
            layer.setMasksToBounds(true);
        }
    }
    // Recompute the shadow from the clipped shape.
    ns_window.invalidateShadow();
    Ok(())
}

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

/// A click outside the capture bar (into another app or another flow window)
/// hides it, like Escape. The draft stays in the box for next time.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != WINDOW_LABEL || !matches!(event, WindowEvent::Focused(false)) {
        return;
    }
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    if let Err(err) = hide(window.app_handle()) {
        eprintln!("flow: failed to hide capture window: {err}");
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
