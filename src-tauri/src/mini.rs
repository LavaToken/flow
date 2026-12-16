//! The crop-out window: a small, frameless list of the most relevant notes that
//! floats above every app. The main window's crop-out button swaps to it, and
//! its expand button swaps back. Created hidden at startup (`tauri.conf.json`).

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalRect, PhysicalSize, Runtime, Window,
    WindowEvent,
};

use crate::main_window;

/// Window label, as declared in `tauri.conf.json`.
pub const WINDOW_LABEL: &str = "mini";
/// Sent to the mini window each time it is shown, so it reloads and replays its entrance.
pub const SHOWN_EVENT: &str = "mini://shown";
/// Corner radius of the glass (matches `windowEffects.radius` in `tauri.conf.json`).
pub const CORNER_RADIUS: f64 = 18.0;
/// Gap between the window and the screen's top-right corner, in points.
const MARGIN: f64 = 16.0;

/// Set once the window has been placed; after that it stays where the user drags it.
static PLACED: AtomicBool = AtomicBool::new(false);

/// Top-left position for a window of `size` in the top-right corner of `area`,
/// `margin` physical pixels in from each edge.
fn top_right(
    area: PhysicalRect<i32, u32>,
    size: PhysicalSize<u32>,
    margin: i32,
) -> PhysicalPosition<i32> {
    let right = area.position.x + area.size.width as i32;
    PhysicalPosition::new(
        (right - size.width as i32 - margin).max(area.position.x),
        area.position.y + margin,
    )
}

/// Lets the window join every Space, including other apps' full-screen ones
/// where macOS allows it. Call only from setup, on the main thread.
#[cfg(target_os = "macos")]
pub fn float_everywhere<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};

    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    let ptr = window.ns_window()?.cast::<NSWindow>();
    // SAFETY: Tauri returns this window's live NSWindow; setup runs on the main thread.
    let Some(ns_window) = (unsafe { ptr.as_ref() }) else {
        return Ok(());
    };
    ns_window.setCollectionBehavior(
        ns_window.collectionBehavior()
            | NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    Ok(())
}

/// Swaps the main window for the mini window. AppKit work runs on the main thread.
pub fn crop_out<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if let Err(err) = crop_out_now(&handle) {
            eprintln!("flow: failed to show the crop-out window: {err}");
        }
    })
}

fn crop_out_now<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(mini) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    let main = app.get_webview_window(main_window::WINDOW_LABEL);
    if !PLACED.load(Ordering::SeqCst) {
        // First time: the top-right corner of the screen the main window is on.
        let monitor = match &main {
            Some(w) => w.current_monitor()?,
            None => None,
        };
        if let Some(monitor) = monitor.or(mini.primary_monitor()?) {
            let margin = (MARGIN * monitor.scale_factor()).round() as i32;
            mini.set_position(top_right(*monitor.work_area(), mini.outer_size()?, margin))?;
            PLACED.store(true, Ordering::SeqCst);
        }
    }
    if let Some(main) = main {
        main.hide()?;
    }
    mini.show()?;
    mini.emit(SHOWN_EVENT, ())?;
    Ok(())
}

/// Hides the mini window (if it is up). The main window's `show` calls this.
pub fn hide<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    match app.get_webview_window(WINDOW_LABEL) {
        Some(mini) if mini.is_visible()? => mini.hide(),
        _ => Ok(()),
    }
}

/// Closing the mini window (Cmd+W) goes back to the main window instead.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != WINDOW_LABEL {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        if let Err(err) = main_window::show(window.app_handle()) {
            eprintln!("flow: failed to show main window: {err}");
        }
    }
}

/// The main window's crop-out button.
#[tauri::command]
pub fn crop_out_main<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    crop_out(&app).map_err(|e| e.to_string())
}

/// The mini window's expand button: back to the full window.
#[tauri::command]
pub fn expand_mini<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    main_window::show(&app).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(x: i32, y: i32, w: u32, h: u32) -> PhysicalRect<i32, u32> {
        PhysicalRect {
            position: PhysicalPosition::new(x, y),
            size: PhysicalSize::new(w, h),
        }
    }

    #[test]
    fn places_in_the_top_right_corner_inside_the_margin() {
        let pos = top_right(area(0, 50, 2880, 1750), PhysicalSize::new(600, 500), 32);
        assert_eq!(pos, PhysicalPosition::new(2248, 82));
    }

    #[test]
    fn follows_a_second_screen_and_never_leaves_its_left_edge() {
        let pos = top_right(area(-1920, 0, 1920, 1080), PhysicalSize::new(400, 300), 20);
        assert_eq!(pos, PhysicalPosition::new(-420, 20));
        let narrow = top_right(area(100, 0, 300, 300), PhysicalSize::new(400, 300), 20);
        assert_eq!(narrow.x, 100);
    }
}
