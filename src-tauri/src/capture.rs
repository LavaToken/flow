//! The quick-capture window: a small, frameless, always-on-top input that is
//! created hidden at startup (see `tauri.conf.json`) so showing it is instant.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, Runtime, Window, WindowEvent};

/// Window label, as declared in `tauri.conf.json`.
pub const WINDOW_LABEL: &str = "capture";

/// Default global shortcut. The user can pick another in settings (see hotkey.rs).
/// Matches `DEFAULT_HOTKEY` in src/settings/hotkey.ts.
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
    round_window_corners(app, WINDOW_LABEL, CORNER_RADIUS)
}

/// Clips a borderless window's frame to rounded corners of `radius` points (see
/// `round_corners`). Call only from setup, on the main thread.
#[cfg(target_os = "macos")]
pub fn round_window_corners<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    radius: f64,
) -> tauri::Result<()> {
    use objc2_app_kit::NSWindow;

    let Some(window) = app.get_webview_window(label) else {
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
            layer.setCornerRadius(radius);
            layer.setMasksToBounds(true);
        }
    }
    // Recompute the shadow from the clipped shape.
    ns_window.invalidateShadow();
    Ok(())
}

/// Keeps the rest of flow out of the way while the capture bar is up (macOS).
///
/// Showing the bar activates flow, and macOS brings an active app's main window
/// (the list) to the front with it, so it would flash over the app the user was
/// in. When the bar is opened from another app, flow's other windows are taken
/// off screen first and put back behind everything once the bar closes, and
/// focus goes back to that app.
#[cfg(target_os = "macos")]
mod focus {
    use super::WINDOW_LABEL;
    use objc2_app_kit::{
        NSApplicationActivationOptions, NSRunningApplication, NSWindow, NSWorkspace,
    };
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicI32, Ordering};
    use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

    /// Process id of the app the user was in; 0 when it was flow itself.
    static PID: AtomicI32 = AtomicI32::new(0);
    /// Labels of the flow windows taken off screen while the bar is up.
    static PARKED: Mutex<Vec<String>> = Mutex::new(Vec::new());

    /// Runs `f` on the window's NSWindow. Main thread only.
    fn with_ns_window<R: Runtime>(window: &WebviewWindow<R>, f: impl FnOnce(&NSWindow)) {
        let Ok(ptr) = window.ns_window() else { return };
        // SAFETY: Tauri returns the window's live NSWindow, and every caller runs
        // on the main thread (see `capture::show` and `capture::hide`).
        if let Some(ns_window) = unsafe { ptr.cast::<NSWindow>().as_ref() } {
            f(ns_window);
        }
    }

    /// Call before the bar is shown: remembers the app in front and, if it isn't
    /// flow, takes flow's other visible windows off screen.
    pub fn before_show<R: Runtime>(app: &AppHandle<R>) {
        let front = NSWorkspace::sharedWorkspace().frontmostApplication();
        let ours = NSRunningApplication::currentApplication().processIdentifier();
        let pid = front.map_or(0, |a| a.processIdentifier());
        let from_elsewhere = pid != ours && pid != 0;
        PID.store(if from_elsewhere { pid } else { 0 }, Ordering::SeqCst);
        if !from_elsewhere {
            return;
        }
        let Ok(mut parked) = PARKED.lock() else {
            return;
        };
        for (label, window) in app.webview_windows() {
            // The crop-out window floats above everything anyway; leave it be.
            if label == WINDOW_LABEL
                || label == crate::mini::WINDOW_LABEL
                || !window.is_visible().unwrap_or(false)
            {
                continue;
            }
            with_ns_window(&window, |w| w.orderOut(None));
            parked.push(label);
        }
    }

    /// Whether the bar was opened from another app.
    pub fn came_from_elsewhere() -> bool {
        PID.load(Ordering::SeqCst) != 0
    }

    /// Call after the bar is hidden. With `return_focus`, activates the app the user
    /// was in (Escape, Enter, the hotkey); otherwise focus is already where the
    /// user put it (a click elsewhere, Spotlight). Puts parked windows back,
    /// behind everything. Returns whether focus went back to that app.
    pub fn after_hide<R: Runtime>(app: &AppHandle<R>, return_focus: bool) -> bool {
        let pid = PID.swap(0, Ordering::SeqCst);
        let restored = return_focus
            && pid != 0
            && NSRunningApplication::runningApplicationWithProcessIdentifier(pid)
                .is_some_and(|a| a.activateWithOptions(NSApplicationActivationOptions::empty()));
        let labels = PARKED
            .lock()
            .map(|mut p| std::mem::take(&mut *p))
            .unwrap_or_default();
        for label in labels {
            if let Some(window) = app.get_webview_window(&label) {
                with_ns_window(&window, |w| w.orderBack(None));
            }
        }
        restored
    }
}

/// Shows the capture bar. AppKit work runs on the main thread.
pub fn show<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if let Err(err) = show_now(&handle) {
            eprintln!("flow: failed to show capture window: {err}");
        }
    })
}

fn show_now<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    #[cfg(target_os = "macos")]
    if !window.is_visible().unwrap_or(false) {
        focus::before_show(app);
    }
    window.center()?;
    window.show()?;
    window.set_focus()?;
    window.emit(SHOWN_EVENT, ())?;
    Ok(())
}

/// Hides the capture bar and hands focus back (Escape, Enter, the hotkey).
pub fn hide<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if let Err(err) = hide_now(&handle, true) {
            eprintln!("flow: failed to hide capture window: {err}");
        }
    })
}

/// `return_focus`: activate the app the user came from. False when the user
/// already moved focus elsewhere (a click outside, Spotlight).
fn hide_now<R: Runtime>(app: &AppHandle<R>, return_focus: bool) -> tauri::Result<()> {
    // Hiding makes the bar lose focus; that focus event must not start a second hide.
    if HIDING.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let result = hide_inner(app, return_focus);
    HIDING.store(false, Ordering::SeqCst);
    result
}

/// Set while `hide_now` runs.
static HIDING: AtomicBool = AtomicBool::new(false);

fn hide_inner<R: Runtime>(app: &AppHandle<R>, return_focus: bool) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    #[cfg(target_os = "macos")]
    {
        // Hide first, while flow's other windows are still off screen, so macOS
        // has no other flow window to bring forward; then hand focus back.
        let came_from_elsewhere = focus::came_from_elsewhere();
        window.hide()?;
        let restored = focus::after_hide(app, return_focus);
        if restored || (return_focus && came_from_elsewhere) {
            return Ok(());
        }
        if !return_focus {
            return Ok(());
        }
        // Opened from within flow (or that app has quit). With no other flow
        // window open, hiding the app hands focus back to whatever is underneath.
        let other_visible = app
            .webview_windows()
            .values()
            .any(|w| w.label() != WINDOW_LABEL && w.is_visible().unwrap_or(false));
        if !other_visible {
            app.hide()?;
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = return_focus;
        window.hide()
    }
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
    // Focus already went where the user wanted (another app, Spotlight, another
    // flow window): get out of the way without taking it back. Window events
    // arrive on the main thread.
    if let Err(err) = hide_now(window.app_handle(), false) {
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
