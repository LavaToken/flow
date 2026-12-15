//! The main (expanded) window and the settings window: hidden instead of
//! closed, and reopened from the tray menu or, on macOS, the dock icon.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Runtime, Window, WindowEvent};

/// Window label, as declared in `tauri.conf.json`.
pub const WINDOW_LABEL: &str = "main";
/// The settings window, also declared (hidden) in `tauri.conf.json`.
pub const SETTINGS_LABEL: &str = "settings";
/// Sent to the settings window when it is shown, so it rereads settings.
pub const SETTINGS_SHOWN_EVENT: &str = "settings://shown";

const MENU_OPEN: &str = "open";
const MENU_SETTINGS: &str = "settings";
const MENU_QUIT: &str = "quit";

fn show_window<R: Runtime>(app: &AppHandle<R>, label: &str) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(label) else {
        return Ok(());
    };
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

pub fn show<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    show_window(app, WINDOW_LABEL)
}

pub fn show_settings<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    show_window(app, SETTINGS_LABEL)?;
    app.emit_to(SETTINGS_LABEL, SETTINGS_SHOWN_EVENT, ())
}

/// Opens the settings window (from the main window's gear button or Cmd+,).
#[tauri::command]
pub fn open_settings<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    show_settings(&app).map_err(|e| e.to_string())
}

/// Closing the main or settings window hides it, so the app (and the capture
/// hotkey) keeps running.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != WINDOW_LABEL && window.label() != SETTINGS_LABEL {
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
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
