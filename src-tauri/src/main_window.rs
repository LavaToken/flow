//! The main (expanded) window: hidden instead of closed, and reopened from the
//! tray menu or, on macOS, the dock icon. Settings are a view inside it.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Runtime, Window, WindowEvent};

/// Window label, as declared in `tauri.conf.json`.
pub const WINDOW_LABEL: &str = "main";
/// Sent to the main window to show its settings view (see `src/domain/events.ts`).
pub const OPEN_SETTINGS_EVENT: &str = "settings://open";

const MENU_OPEN: &str = "open";
const MENU_SETTINGS: &str = "settings";
const MENU_QUIT: &str = "quit";

/// Shows the main window, swapping out the crop-out window if it is up.
pub fn show<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    crate::mini::hide(app)?;
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

/// Shows the main window on its settings view (the tray's "Settings…").
pub fn show_settings<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    show(app)?;
    app.emit_to(WINDOW_LABEL, OPEN_SETTINGS_EVENT, ())
}

/// Closing the main window hides it, so the app (and the capture hotkey) keeps running.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != WINDOW_LABEL {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        if let Err(err) = window.hide() {
            eprintln!("flow: failed to hide main window: {err}");
        }
    }
}

/// Tray icon with "Open flow", "Settings…" and "Quit flow".
pub fn setup_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, MENU_OPEN, "Open flow", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, MENU_SETTINGS, "Settings…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "Quit flow", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &settings, &quit])?;

    let mut tray = TrayIconBuilder::with_id("flow")
        .tooltip("flow")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN => {
                if let Err(err) = show(app) {
                    eprintln!("flow: failed to show main window: {err}");
                }
            }
            MENU_SETTINGS => {
                if let Err(err) = show_settings(app) {
                    eprintln!("flow: failed to show settings: {err}");
                }
            }
            MENU_QUIT => app.exit(0),
            _ => {}
        });
    // macOS: the monochrome wave mark as a template image, so the menu bar tints it
    // for light and dark mode. Elsewhere the app icon reads better on any taskbar.
    #[cfg(target_os = "macos")]
    {
        tray = tray.icon_templated(tauri::include_image!("icons/tray.png"));
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
