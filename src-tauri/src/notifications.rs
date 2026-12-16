//! Due-time reminders. The frontend computes the full list (see
//! src/notifications/schedule.ts) and replaces the schedule with
//! `set_notification_schedule`; this module keeps one timer per note and shows
//! a native notification when it fires. Timers live here rather than in JS
//! because macOS throttles timers in hidden webviews.
//!
//! In a bundled macOS app, reminders go through Apple's UserNotifications
//! (swift/Notifications.swift): flow asks for permission the first time it has
//! a reminder to schedule, banners show even while flow is in front, and a
//! click opens the main window on that note. Reminder banners carry snooze
//! buttons; a press goes to the capture window (which owns the database) as
//! `notes://snooze`. Elsewhere (and in `tauri dev`, which isn't a bundle)
//! tauri-plugin-notification shows them, without buttons.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_notification::NotificationExt;

use crate::{capture, main_window};

/// Sent to the main window with a note id when the user clicks its reminder
/// (see `src/domain/events.ts`).
pub const OPEN_NOTE_EVENT: &str = "notes://open";

/// Sent to the capture window when a snooze button on a banner is pressed,
/// with `{ id, option }` (see `src/domain/events.ts`).
pub const SNOOZE_EVENT: &str = "notes://snooze";

/// Sent to the capture window after a notification fires, with its id, so the
/// next daily digest gets scheduled (no polling).
pub const FIRED_EVENT: &str = "notifications://fired";

/// Longest single sleep. Re-checking the wall clock this often means a Mac
/// that slept past a due time still fires soon after it wakes.
const MAX_SLEEP: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
pub struct Reminder {
    id: String,
    /// Milliseconds since the Unix epoch.
    at_ms: f64,
    title: String,
    body: String,
    /// `reminder` (snooze buttons) or `digest` (none).
    kind: String,
}

#[derive(Default)]
pub struct Scheduler {
    entries: Mutex<HashMap<String, (Reminder, JoinHandle<()>)>>,
}

/// Which scheduled ids to cancel and which reminders to (re)start so the
/// schedule matches `next`. Unchanged reminders keep their running timer.
fn plan<'a>(
    current: &HashMap<String, Reminder>,
    next: &'a [Reminder],
) -> (Vec<String>, Vec<&'a Reminder>) {
    let wanted: HashMap<&str, &Reminder> = next.iter().map(|r| (r.id.as_str(), r)).collect();
    let cancel = current
        .iter()
        .filter(|(id, r)| wanted.get(id.as_str()) != Some(r))
        .map(|(id, _)| id.clone())
        .collect();
    let start = wanted
        .into_values()
        .filter(|r| current.get(&r.id) != Some(*r))
        .collect();
    (cancel, start)
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

async fn wait_until(at_ms: f64) {
    loop {
        let remaining = at_ms - now_ms();
        if remaining <= 0.0 {
            return;
        }
        let wait = Duration::from_millis(remaining.ceil() as u64).min(MAX_SLEEP);
        tokio::time::sleep(wait).await;
    }
}

fn spawn<R: Runtime>(app: AppHandle<R>, reminder: Reminder) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        wait_until(reminder.at_ms).await;
        match deliver(
            &app,
            &reminder.id,
            &reminder.title,
            &reminder.body,
            &reminder.kind,
        )
        .await
        {
            Ok(()) => eprintln!("flow: showed reminder {}", reminder.id),
            Err(err) => eprintln!("flow: failed to show reminder {}: {err}", reminder.id),
        }
        if let Err(err) = app.emit_to(capture::WINDOW_LABEL, FIRED_EVENT, &reminder.id) {
            eprintln!("flow: failed to report reminder {}: {err}", reminder.id);
        }
        let scheduler = app.state::<Scheduler>();
        let Ok(mut entries) = scheduler.entries.lock() else {
            return;
        };
        if entries
            .get(&reminder.id)
            .is_some_and(|(r, _)| *r == reminder)
        {
            entries.remove(&reminder.id);
        }
    })
}

/// Shows a notification now: UserNotifications where it works, else the plugin.
async fn deliver<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    title: &str,
    body: &str,
    kind: &str,
) -> Result<(), String> {
    if native::supported() {
        return native::show(id, title, body, kind).await;
    }
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|err| err.to_string())
}

/// Set once flow has asked for permission this run.
static ASKED: AtomicBool = AtomicBool::new(false);

/// Asks for permission the first time there is a reminder to schedule. macOS
/// shows its prompt only once ever; later asks return the user's choice.
fn ask_once() {
    if !native::supported() || ASKED.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async {
        let granted = native::request().await;
        eprintln!(
            "flow: notifications {}",
            if granted { "allowed" } else { "not allowed" }
        );
    });
}

/// Whether flow may show notifications, and how (what the user picked in System Settings).
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct NotificationStatus {
    /// granted, denied, not_determined, or unsupported (not a bundled macOS app).
    permission: String,
    /// banner, alert, none or unknown.
    style: String,
}

fn parse_status(text: &str) -> NotificationStatus {
    let mut parts = text.split_whitespace();
    let permission = parts.next().unwrap_or("unsupported").to_string();
    let style = parts.next().unwrap_or("unknown").to_string();
    NotificationStatus { permission, style }
}

/// Installs the click handler for reminders. Call once from setup.
pub fn setup(app: &AppHandle) {
    native::setup(app);
}

/// What a snooze button sends to the capture window.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
struct SnoozeRequest {
    id: String,
    /// `10m`, `1h` or `tomorrow` (see `src/domain/snooze.ts`).
    option: String,
}

/// The snooze option for a banner button's action id, if it is one.
fn snooze_option(action: &str) -> Option<&str> {
    match action.strip_prefix("snooze.")? {
        option @ ("10m" | "1h" | "tomorrow") => Some(option),
        _ => None,
    }
}

/// Hands a snooze button press to the capture window, which saves it.
fn snooze_note<R: Runtime>(app: &AppHandle<R>, id: &str, action: &str) {
    let Some(option) = snooze_option(action) else {
        eprintln!("flow: unknown notification action {action}");
        return;
    };
    let request = SnoozeRequest {
        id: id.to_string(),
        option: option.to_string(),
    };
    if let Err(err) = app.emit_to(capture::WINDOW_LABEL, SNOOZE_EVENT, request) {
        eprintln!("flow: failed to snooze {id}: {err}");
    }
}

/// Opens the main window on the note whose reminder was clicked.
fn open_note<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if let Err(err) = main_window::show(app) {
        eprintln!("flow: failed to show main window: {err}");
    }
    if let Err(err) = app.emit_to(main_window::WINDOW_LABEL, OPEN_NOTE_EVENT, id) {
        eprintln!("flow: failed to open note {id}: {err}");
    }
}

#[tauri::command]
pub async fn notification_status() -> NotificationStatus {
    parse_status(&native::status().await)
}

/// Asks for permission (macOS prompts only the first time), then reports the status.
#[tauri::command]
pub async fn request_notifications() -> NotificationStatus {
    ASKED.store(true, Ordering::SeqCst);
    native::request().await;
    parse_status(&native::status().await)
}

/// Opens System Settings › Notifications at flow, where the user allows
/// notifications and picks Banners or Alerts.
#[tauri::command]
pub fn open_notification_settings<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    native::open_settings(&app.config().identifier)
}

/// Shows a sample reminder now, from the settings view.
#[tauri::command]
pub async fn send_test_notification<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    deliver(
        &app,
        "flow-test",
        "flow",
        "Reminders will look like this.",
        "reminder",
    )
    .await
}

/// Replaces the whole schedule: cancels reminders not in `reminders` (or
/// changed), starts new ones, and leaves unchanged ones running.
#[tauri::command]
pub fn set_notification_schedule<R: Runtime>(
    app: AppHandle<R>,
    scheduler: State<'_, Scheduler>,
    reminders: Vec<Reminder>,
) -> Result<(), String> {
    let mut entries = scheduler
        .entries
        .lock()
        .map_err(|_| "reminder schedule lock poisoned".to_string())?;
    let current: HashMap<String, Reminder> = entries
        .iter()
        .map(|(id, (r, _))| (id.clone(), r.clone()))
        .collect();
    if !reminders.is_empty() {
        ask_once();
    }
    let (cancel, start) = plan(&current, &reminders);
    for id in cancel {
        if let Some((_, handle)) = entries.remove(&id) {
            handle.abort();
        }
    }
    for reminder in start {
        let handle = spawn(app.clone(), reminder.clone());
        entries.insert(reminder.id.clone(), (reminder.clone(), handle));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
mod native {
    use std::ffi::{CStr, CString, c_char, c_void};
    use std::sync::OnceLock;
    use std::sync::mpsc::{SyncSender, sync_channel};
    use tauri::AppHandle;

    type BoolCallback = extern "C" fn(*mut c_void, bool);
    type TextCallback = extern "C" fn(*mut c_void, *const c_char);
    type OpenedCallback = extern "C" fn(*const c_char);
    type ActionCallback = extern "C" fn(*const c_char, *const c_char);

    unsafe extern "C" {
        fn flow_notify_supported() -> bool;
        fn flow_notify_setup(opened: OpenedCallback, action: ActionCallback);
        fn flow_notify_request(context: *mut c_void, callback: BoolCallback);
        fn flow_notify_status(context: *mut c_void, callback: TextCallback);
        fn flow_notify_show(
            id: *const c_char,
            title: *const c_char,
            body: *const c_char,
            kind: *const c_char,
            context: *mut c_void,
            callback: TextCallback,
        );
    }

    /// The app, for the click handler (Swift calls it with no context).
    static APP: OnceLock<AppHandle> = OnceLock::new();

    pub fn supported() -> bool {
        // SAFETY: reads the main bundle; no arguments.
        unsafe { flow_notify_supported() }
    }

    extern "C" fn on_opened(id: *const c_char) {
        if id.is_null() {
            return;
        }
        // SAFETY: Swift passes a NUL-terminated string valid for this call.
        let id = unsafe { CStr::from_ptr(id) }.to_string_lossy().into_owned();
        if let Some(app) = APP.get() {
            super::open_note(app, &id);
        }
    }

    extern "C" fn on_action(id: *const c_char, action: *const c_char) {
        if id.is_null() || action.is_null() {
            return;
        }
        // SAFETY: Swift passes NUL-terminated strings valid for this call.
        let (id, action) = unsafe {
            (
                CStr::from_ptr(id).to_string_lossy().into_owned(),
                CStr::from_ptr(action).to_string_lossy().into_owned(),
            )
        };
        if let Some(app) = APP.get() {
            super::snooze_note(app, &id, &action);
        }
    }

    pub fn setup(app: &AppHandle) {
        if APP.set(app.clone()).is_ok() {
            // SAFETY: both callbacks live for the whole program.
            unsafe { flow_notify_setup(on_opened, on_action) };
        }
    }

    extern "C" fn on_bool(context: *mut c_void, value: bool) {
        // SAFETY: `context` is the Box made in `request`; Swift calls this exactly once.
        let sender = unsafe { Box::from_raw(context.cast::<SyncSender<bool>>()) };
        let _ = sender.send(value);
    }

    extern "C" fn on_text(context: *mut c_void, text: *const c_char) {
        // SAFETY: `context` is the Box made in `text_call`; Swift calls this exactly once.
        let sender = unsafe { Box::from_raw(context.cast::<SyncSender<Option<String>>>()) };
        let text = (!text.is_null()).then(|| {
            // SAFETY: Swift passes a NUL-terminated string valid for this call.
            unsafe { CStr::from_ptr(text) }
                .to_string_lossy()
                .into_owned()
        });
        let _ = sender.send(text);
    }

    pub async fn request() -> bool {
        let (sender, receiver) = sync_channel::<bool>(1);
        let context = Box::into_raw(Box::new(sender)).cast::<c_void>();
        // SAFETY: Swift hands `context` back to `on_bool` exactly once.
        unsafe { flow_notify_request(context, on_bool) };
        tauri::async_runtime::spawn_blocking(move || receiver.recv().unwrap_or(false))
            .await
            .unwrap_or(false)
    }

    /// Runs a Swift call that answers once through a `TextCallback`.
    async fn text_call(call: impl FnOnce(*mut c_void)) -> Option<String> {
        let (sender, receiver) = sync_channel::<Option<String>>(1);
        call(Box::into_raw(Box::new(sender)).cast::<c_void>());
        tauri::async_runtime::spawn_blocking(move || receiver.recv().ok().flatten())
            .await
            .ok()
            .flatten()
    }

    pub async fn status() -> String {
        // SAFETY: Swift hands the context back to `on_text` exactly once.
        text_call(|context| unsafe { flow_notify_status(context, on_text) })
            .await
            .unwrap_or_else(|| "unsupported unknown".into())
    }

    pub async fn show(id: &str, title: &str, body: &str, kind: &str) -> Result<(), String> {
        let id = CString::new(id).map_err(|e| e.to_string())?;
        let title = CString::new(title).map_err(|e| e.to_string())?;
        let body = CString::new(body).map_err(|e| e.to_string())?;
        let kind = CString::new(kind).map_err(|e| e.to_string())?;
        // SAFETY: Swift copies the strings before returning and hands the
        // context back to `on_text` exactly once.
        let error = text_call(|context| unsafe {
            flow_notify_show(
                id.as_ptr(),
                title.as_ptr(),
                body.as_ptr(),
                kind.as_ptr(),
                context,
                on_text,
            )
        })
        .await;
        error.map_or(Ok(()), Err)
    }

    pub fn open_settings(identifier: &str) -> Result<(), String> {
        let url = format!(
            "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id={identifier}"
        );
        std::process::Command::new("open")
            .arg(&url)
            .status()
            .map_err(|err| err.to_string())
            .and_then(|status| {
                if status.success() {
                    Ok(())
                } else {
                    Err(format!("open {url} failed: {status}"))
                }
            })
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    use tauri::AppHandle;

    pub fn supported() -> bool {
        false
    }

    pub fn setup(_app: &AppHandle) {}

    pub async fn request() -> bool {
        false
    }

    pub async fn status() -> String {
        "unsupported unknown".into()
    }

    pub async fn show(_id: &str, _title: &str, _body: &str, _kind: &str) -> Result<(), String> {
        Err("system notifications are only used on macOS".into())
    }

    pub fn open_settings(_identifier: &str) -> Result<(), String> {
        Err("notification settings are only linked on macOS".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_swift_status() {
        assert_eq!(
            parse_status("granted banner"),
            NotificationStatus {
                permission: "granted".into(),
                style: "banner".into()
            }
        );
        assert_eq!(parse_status("").permission, "unsupported");
        assert_eq!(parse_status("denied").style, "unknown");
    }

    #[test]
    fn a_test_binary_is_not_a_bundle() {
        assert!(!native::supported());
    }

    fn reminder(id: &str, at_ms: f64) -> Reminder {
        Reminder {
            id: id.into(),
            at_ms,
            title: format!("Title {id}"),
            body: "Due 3:30 PM".into(),
            kind: "reminder".into(),
        }
    }

    #[test]
    fn reads_snooze_actions() {
        assert_eq!(snooze_option("snooze.10m"), Some("10m"));
        assert_eq!(snooze_option("snooze.tomorrow"), Some("tomorrow"));
        assert_eq!(snooze_option("snooze.forever"), None);
        assert_eq!(snooze_option("open"), None);
    }

    #[test]
    fn plan_adds_moves_cancels_and_keeps() {
        let current: HashMap<String, Reminder> = [
            reminder("keep", 1.0),
            reminder("move", 2.0),
            reminder("gone", 3.0),
        ]
        .into_iter()
        .map(|r| (r.id.clone(), r))
        .collect();
        let next = [
            reminder("keep", 1.0),
            reminder("move", 5.0),
            reminder("new", 4.0),
        ];

        let (mut cancel, start) = plan(&current, &next);
        cancel.sort();
        let mut start: Vec<_> = start.into_iter().map(|r| r.id.as_str()).collect();
        start.sort();

        assert_eq!(cancel, ["gone", "move"]);
        assert_eq!(start, ["move", "new"]);
    }

    #[test]
    fn plan_with_empty_next_cancels_everything() {
        let current: HashMap<String, Reminder> = [(String::from("a"), reminder("a", 1.0))]
            .into_iter()
            .collect();
        let (cancel, start) = plan(&current, &[]);
        assert_eq!(cancel, ["a"]);
        assert!(start.is_empty());
    }

    #[test]
    fn wait_until_returns_at_once_for_past_times() {
        tauri::async_runtime::block_on(wait_until(now_ms() - 1_000.0));
    }
}
