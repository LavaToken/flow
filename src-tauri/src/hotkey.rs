//! The global capture hotkey: registered at startup from settings.json (or the
//! default), and changed live from the settings screen.

use std::str::FromStr;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::{capture, settings};

#[derive(Default)]
pub struct Hotkey(Mutex<HotkeyState>);

#[derive(Default)]
struct HotkeyState {
    /// The accelerator in use, as written (e.g. "CmdOrCtrl+Shift+Space").
    /// None when nothing could be registered.
    current: Option<String>,
    /// True while the settings screen records a new shortcut, so pressing the
    /// old one doesn't pop up the capture window.
    suspended: bool,
}

fn parse(accelerator: &str) -> Result<Shortcut, String> {
    Shortcut::from_str(accelerator)
        .map_err(|err| format!("{accelerator} is not a valid shortcut: {err}"))
}

fn register<R: Runtime>(app: &AppHandle<R>, accelerator: &str) -> Result<(), String> {
    app.global_shortcut()
        .register(parse(accelerator)?)
        .map_err(|err| format!("could not register {accelerator}: {err}"))
}

fn unregister<R: Runtime>(app: &AppHandle<R>, accelerator: &str) {
    if let Ok(shortcut) = parse(accelerator)
        && let Err(err) = app.global_shortcut().unregister(shortcut)
    {
        eprintln!("flow: could not unregister {accelerator}: {err}");
    }
}

/// Installs the global-shortcut plugin and registers the saved hotkey, falling
/// back to the default. Another app may already own a shortcut: flow keeps
/// running so notes stay reachable, and the user can pick another one.
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    app.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _shortcut, event| {
                if event.state() == ShortcutState::Pressed
                    && let Err(err) = capture::toggle(app)
                {
                    eprintln!("flow: failed to toggle capture window: {err}");
                }
            })
            .build(),
    )?;
    app.manage(Hotkey::default());

    let saved = settings::path(app)
        .and_then(|path| settings::read(&path))
        .and_then(|text| settings::hotkey(&text));
    let candidates = saved
        .into_iter()
        .chain(std::iter::once(capture::DEFAULT_SHORTCUT.to_string()));
    for accelerator in candidates {
        match register(app, &accelerator) {
            Ok(()) => {
                if let Ok(mut state) = app.state::<Hotkey>().0.lock() {
                    state.current = Some(accelerator);
                }
                break;
            }
            Err(err) => eprintln!("flow: {err}"),
        }
    }
    Ok(())
}

/// The hotkey in use, or None if none could be registered.
#[tauri::command]
pub fn capture_hotkey(state: State<'_, Hotkey>) -> Result<Option<String>, String> {
    let state = state.0.lock().map_err(|e| e.to_string())?;
    Ok(state.current.clone())
}

/// Switches to a new hotkey. The new one is registered before the old one is
/// released, so on failure the old hotkey keeps working.
#[tauri::command]
pub fn set_capture_hotkey<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Hotkey>,
    accelerator: String,
) -> Result<(), String> {
    let accelerator = accelerator.trim().to_string();
    let new = parse(&accelerator)?;
    let mut state = state.0.lock().map_err(|e| e.to_string())?;
    let old = state.current.clone();
    if old.as_deref().and_then(|a| parse(a).ok()) == Some(new) {
        state.current = Some(accelerator);
        return Ok(());
    }
    if !state.suspended {
        register(&app, &accelerator)?;
        if let Some(old) = &old {
            unregister(&app, old);
        }
    }
    state.current = Some(accelerator);
    Ok(())
}

/// Pauses (true) or restores (false) the hotkey while a new one is recorded.
#[tauri::command]
pub fn suspend_capture_hotkey<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Hotkey>,
    suspended: bool,
) -> Result<(), String> {
    let mut state = state.0.lock().map_err(|e| e.to_string())?;
    if state.suspended == suspended {
        return Ok(());
    }
    state.suspended = suspended;
    let Some(current) = state.current.clone() else {
        return Ok(());
    };
    if suspended {
        unregister(&app, &current);
        Ok(())
    } else {
        register(&app, &current)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_accelerators() {
        assert!(parse(capture::DEFAULT_SHORTCUT).is_ok());
        assert!(parse("Alt+Shift+KeyN").is_ok());
        assert!(parse("Ctrl+").is_err());
        assert_eq!(
            parse("CmdOrCtrl+Shift+Space"),
            parse("cmdorctrl+shift+space")
        );
    }
}
