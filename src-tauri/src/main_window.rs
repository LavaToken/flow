//! The main (expanded) window: hidden instead of closed, and reopened from
//! the tray menu or, on macOS, the dock icon.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Runtime, Window, WindowEvent};

/// Window label, as declared in `tauri.conf.json`.
pub const WINDOW_LABEL: &str = "main";

const MENU_OPEN: &str = "open";
const MENU_QUIT: &str = "quit";

pub fn show<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    window.unminimize()?;
    window.show()?;
    window.set_focus()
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

/// Tray icon with "Open flow" and "Quit flow".
pub fn setup_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, MENU_OPEN, "Open flow", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "Quit flow", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;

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
            MENU_QUIT => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
