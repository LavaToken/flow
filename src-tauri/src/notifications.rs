//! Due-time reminders. The frontend computes the full list (see
//! src/notifications/schedule.ts) and replaces the schedule with
//! `set_notification_schedule`; this module keeps one timer, set for the
//! earliest reminder, and shows a native notification when one is due. Timers live here rather than in JS
//! because macOS throttles timers in hidden webviews.
//!
//! In a bundled macOS app, reminders go through Apple's UserNotifications
//! (swift/Notifications.swift): flow asks for permission the first time it has
//! a reminder to schedule, banners show even while flow is in front, and a
//! click opens the main window on that note. Reminder banners carry Done
//! and snooze buttons; a press goes to the capture window (which owns the
//! database) as `notes://done` or `notes://snooze`. A click or press can be what
//! launches flow, so events wait in `Inbox` until their window listens. Elsewhere (and in `tauri dev`, which isn't a bundle)
//! tauri-plugin-notification shows them, without buttons.

use std::collections::{HashMap, HashSet};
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

/// Sent to the capture window with a note id when Done on its banner is pressed.
pub const DONE_EVENT: &str = "notes://done";

/// Sent to the capture window after a notification went out, with its id, so it
/// is marked as sent and the next daily digest gets scheduled (no polling).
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
    /// `reminder` (Done and snooze buttons) or `digest` (none).
    kind: String,
}

#[derive(Clone, Debug, PartialEq)]
struct Entry {
    reminder: Reminder,
    /// Being shown right now; the timer skips it.
    firing: bool,
}

type Entries = HashMap<String, Entry>;

#[derive(Default)]
struct Schedule {
    entries: Entries,
    /// When each reminder shown this run was set for. The frontend may list one
    /// again before it has noted that it went out; the same time isn't shown twice.
    shown: HashMap<String, f64>,
    /// The one timer, running while a reminder is waiting.
    timer: Option<JoinHandle<()>>,
}

#[derive(Default)]
pub struct Scheduler {
    schedule: Mutex<Schedule>,
}

/// Makes `entries` match `next`. A reminder being shown right now stays until
/// that is done, and one already `shown` is skipped, so the same one listed
/// again isn't shown twice (its text may differ: "Due" becomes "Was due"); one
/// with a new time (snoozed, say) takes its place and waits for that.
fn replace(entries: &mut Entries, shown: &HashMap<String, f64>, next: Vec<Reminder>) {
    entries.retain(|_, entry| entry.firing);
    for reminder in next {
        if shown.get(&reminder.id) == Some(&reminder.at_ms) {
            continue;
        }
        if entries
            .get(&reminder.id)
            .is_none_or(|entry| entry.reminder.at_ms != reminder.at_ms)
        {
            let id = reminder.id.clone();
            let entry = Entry {
                reminder,
                firing: false,
            };
            entries.insert(id, entry);
        }
    }
}

/// Marks the reminders due at `now` as firing and returns them, earliest first,
/// with the time of the next one still waiting.
fn take_due(entries: &mut Entries, now: f64) -> (Vec<Reminder>, Option<f64>) {
    let mut due = Vec::new();
    let mut next: Option<f64> = None;
    for entry in entries.values_mut().filter(|entry| !entry.firing) {
        let at = entry.reminder.at_ms;
        if at <= now {
            entry.firing = true;
            due.push(entry.reminder.clone());
        } else {
            next = Some(next.map_or(at, |n| n.min(at)));
        }
    }
    due.sort_by(|a, b| a.at_ms.total_cmp(&b.at_ms));
    (due, next)
}

/// Forgets a reminder that was shown, unless a new version took its place.
fn finish(entries: &mut Entries, reminder: &Reminder) {
    if entries
        .get(&reminder.id)
        .is_some_and(|entry| entry.firing && entry.reminder.at_ms == reminder.at_ms)
    {
        entries.remove(&reminder.id);
    }
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

/// How long to sleep before looking at the clock again, for a reminder at `at_ms`.
fn sleep_for(at_ms: f64, now: f64) -> Duration {
    Duration::from_millis((at_ms - now).max(0.0).ceil() as u64).min(MAX_SLEEP)
}

/// Runs the timer: fires what is due, then sleeps towards the next reminder.
/// Ends when none is waiting. Its only await is the sleep, so replacing the
/// schedule (which aborts it) never cuts off a reminder being shown.
fn start_timer<R: Runtime>(app: AppHandle<R>) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        loop {
            let (due, next) = {
                let scheduler = app.state::<Scheduler>();
                let Ok(mut schedule) = scheduler.schedule.lock() else {
                    return;
                };
                take_due(&mut schedule.entries, now_ms())
            };
            for reminder in due {
                tauri::async_runtime::spawn(fire(app.clone(), reminder));
            }
            let Some(next) = next else { return };
            tokio::time::sleep(sleep_for(next, now_ms())).await;
        }
    })
}

/// Shows a reminder, reports it to the capture window and forgets it. One that
/// couldn't be shown (notifications are off) isn't reported, so it is listed
/// again, late, if they are turned on within a day. The digest always is: the
/// next one gets scheduled either way.
async fn fire<R: Runtime>(app: AppHandle<R>, reminder: Reminder) {
    let result = deliver(
        &app,
        &reminder.id,
        &reminder.title,
        &reminder.body,
        &reminder.kind,
    )
    .await;
    match &result {
        Ok(()) => eprintln!("flow: showed reminder {}", reminder.id),
        Err(err) => eprintln!("flow: failed to show reminder {}: {err}", reminder.id),
    }
    if let Ok(mut schedule) = app.state::<Scheduler>().schedule.lock() {
        if result.is_ok() {
            schedule.shown.insert(reminder.id.clone(), reminder.at_ms);
        }
        finish(&mut schedule.entries, &reminder);
    }
    if result.is_ok() || reminder.kind == "digest" {
        send(&app, capture::WINDOW_LABEL, FIRED_EVENT, reminder.id.into());
    }
}

/// An event for a window that wasn't listening yet.
#[derive(Clone, Debug, PartialEq)]
struct Waiting {
    window: String,
    event: &'static str,
    payload: serde_json::Value,
}

/// Holds events for windows whose page hasn't loaded yet.
#[derive(Default)]
pub struct Inbox(Mutex<InboxState>);

#[derive(Default)]
struct InboxState {
    /// Labels of the windows that listen (see `notifications_ready`).
    ready: HashSet<String>,
    waiting: Vec<Waiting>,
}

impl InboxState {
    /// `item` back if its window listens; otherwise keeps it for later.
    fn pass(&mut self, item: Waiting) -> Option<Waiting> {
        if self.ready.contains(&item.window) {
            return Some(item);
        }
        self.waiting.push(item);
        None
    }

    /// The window listens now: what was waiting for it, oldest first.
    fn open(&mut self, window: &str) -> Vec<Waiting> {
        self.ready.insert(window.to_string());
        let (mine, rest) = std::mem::take(&mut self.waiting)
            .into_iter()
            .partition(|item| item.window == window);
        self.waiting = rest;
        mine
    }
}

fn emit<R: Runtime>(app: &AppHandle<R>, item: Waiting) {
    if let Err(err) = app.emit_to(item.window.as_str(), item.event, item.payload) {
        eprintln!("flow: failed to send {}: {err}", item.event);
    }
}

/// Sends `event` to `window`, now or as soon as its page listens.
fn send<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    event: &'static str,
    payload: serde_json::Value,
) {
    let item = Waiting {
        window: window.to_string(),
        event,
        payload,
    };
    let passed = match app.state::<Inbox>().0.lock() {
        Ok(mut inbox) => inbox.pass(item),
        Err(_) => Some(item),
    };
    if let Some(item) = passed {
        emit(app, item);
    }
}

/// Called by a window's page once it listens: hands over what came in before.
#[tauri::command]
pub fn notifications_ready<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::WebviewWindow<R>,
    inbox: State<'_, Inbox>,
) -> Result<(), String> {
    let waiting = inbox
        .0
        .lock()
        .map_err(|_| "notification inbox lock poisoned".to_string())?
        .open(window.label());
    for item in waiting {
        emit(&app, item);
    }
    Ok(())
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
        match ask().await {
            Ok(status) => eprintln!("flow: notifications {}", status.permission),
            Err(err) => eprintln!("flow: {err}"),
        }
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

/// What came of asking for permission. An error with the choice still open means
/// macOS never asked the user: it refused this copy of flow, and will again.
fn asked(error: Option<String>, status: NotificationStatus) -> Result<NotificationStatus, String> {
    match error {
        Some(err) if status.permission == "not_determined" => Err(format!(
            "macOS won't let this copy of flow show notifications ({}). Installing flow again may fix it.",
            err.trim_end_matches('.')
        )),
        _ => Ok(status),
    }
}

async fn ask() -> Result<NotificationStatus, String> {
    let error = native::request().await;
    asked(error, parse_status(&native::status().await))
}

/// Installs the click handler for reminders. Call once from setup.
pub fn setup(app: &AppHandle) {
    native::setup(app);
}

/// The snooze option for a banner button's action id, if it is one.
fn snooze_option(action: &str) -> Option<&str> {
    match action.strip_prefix("snooze.")? {
        option @ ("10m" | "1h" | "tomorrow") => Some(option),
        _ => None,
    }
}

/// Hands a button press on a banner to the capture window, which saves it.
fn note_action<R: Runtime>(app: &AppHandle<R>, id: &str, action: &str) {
    if action == "done" {
        send(app, capture::WINDOW_LABEL, DONE_EVENT, id.into());
    } else if let Some(option) = snooze_option(action) {
        // `option`: see `src/domain/snooze.ts`.
        let request = serde_json::json!({ "id": id, "option": option });
        send(app, capture::WINDOW_LABEL, SNOOZE_EVENT, request);
    } else {
        eprintln!("flow: unknown notification action {action}");
    }
}

/// Opens the main window on the note whose reminder was clicked.
fn open_note<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if let Err(err) = main_window::show(app) {
        eprintln!("flow: failed to show main window: {err}");
    }
    send(app, main_window::WINDOW_LABEL, OPEN_NOTE_EVENT, id.into());
}

#[tauri::command]
pub async fn notification_status() -> NotificationStatus {
    parse_status(&native::status().await)
}

/// Asks for permission (macOS prompts only the first time), then reports the
/// status, or why macOS wouldn't ask.
#[tauri::command]
pub async fn request_notifications() -> Result<NotificationStatus, String> {
    ASKED.store(true, Ordering::SeqCst);
    ask().await
}

/// Opens System Settings › Notifications at flow, where the user allows
/// notifications and picks Banners or Alerts.
#[tauri::command]
pub fn open_notification_settings<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    native::open_settings(&app.config().identifier)
}

/// Replaces the whole schedule and restarts the timer for it.
#[tauri::command]
pub fn set_notification_schedule<R: Runtime>(
    app: AppHandle<R>,
    scheduler: State<'_, Scheduler>,
    reminders: Vec<Reminder>,
) -> Result<(), String> {
    let mut schedule = scheduler
        .schedule
        .lock()
        .map_err(|_| "reminder schedule lock poisoned".to_string())?;
    if !reminders.is_empty() {
        ask_once();
    }
    let Schedule { entries, shown, .. } = &mut *schedule;
    replace(entries, shown, reminders);
    if let Some(timer) = schedule.timer.take() {
        timer.abort();
    }
    if schedule.entries.values().any(|entry| !entry.firing) {
        schedule.timer = Some(start_timer(app.clone()));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
mod native {
    use std::ffi::{CStr, CString, c_char, c_void};
    use std::sync::OnceLock;
    use std::sync::mpsc::{SyncSender, sync_channel};
    use tauri::AppHandle;

    type TextCallback = extern "C" fn(*mut c_void, *const c_char);
    type OpenedCallback = extern "C" fn(*const c_char);
    type ActionCallback = extern "C" fn(*const c_char, *const c_char);

    unsafe extern "C" {
        fn flow_notify_supported() -> bool;
        fn flow_notify_setup(opened: OpenedCallback, action: ActionCallback);
        fn flow_notify_request(context: *mut c_void, callback: TextCallback);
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
            super::note_action(app, &id, &action);
        }
    }

    pub fn setup(app: &AppHandle) {
        if APP.set(app.clone()).is_ok() {
            // SAFETY: both callbacks live for the whole program.
            unsafe { flow_notify_setup(on_opened, on_action) };
        }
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

    /// Runs a Swift call that answers once through a `TextCallback`.
    async fn text_call(call: impl FnOnce(*mut c_void)) -> Option<String> {
        let (sender, receiver) = sync_channel::<Option<String>>(1);
        call(Box::into_raw(Box::new(sender)).cast::<c_void>());
        tauri::async_runtime::spawn_blocking(move || receiver.recv().ok().flatten())
            .await
            .ok()
            .flatten()
    }

    /// Asks for permission; macOS's error if it had one.
    pub async fn request() -> Option<String> {
        // SAFETY: Swift hands the context back to `on_text` exactly once.
        text_call(|context| unsafe { flow_notify_request(context, on_text) }).await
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

    pub async fn request() -> Option<String> {
        None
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
    fn says_when_macos_refuses_to_ask() {
        let error = || Some("Notifications are not allowed for this application.".to_string());
        // Still undecided after asking: the button would do nothing, so say why.
        assert!(
            asked(error(), parse_status("not_determined none"))
                .is_err_and(|err| err.contains("not allowed for this application)."))
        );
        // The user said no: that is a status, with its own way to fix it.
        let denied = parse_status("denied none");
        assert_eq!(asked(error(), denied.clone()), Ok(denied));
        let granted = parse_status("granted banner");
        assert_eq!(asked(None, granted.clone()), Ok(granted));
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

    fn schedule(reminders: &[Reminder]) -> Entries {
        let mut entries = Entries::new();
        replace(&mut entries, &HashMap::new(), reminders.to_vec());
        entries
    }

    fn ids(reminders: &[Reminder]) -> Vec<&str> {
        reminders.iter().map(|r| r.id.as_str()).collect()
    }

    #[test]
    fn replacing_adds_moves_and_cancels() {
        let mut entries = schedule(&[
            reminder("keep", 1.0),
            reminder("move", 2.0),
            reminder("gone", 3.0),
        ]);
        let next = [
            reminder("keep", 1.0),
            reminder("move", 5.0),
            reminder("new", 4.0),
        ];
        replace(&mut entries, &HashMap::new(), next.to_vec());
        assert_eq!(entries, schedule(&next));

        replace(&mut entries, &HashMap::new(), Vec::new());
        assert!(entries.is_empty());
    }

    #[test]
    fn fires_what_is_due_earliest_first_then_waits_for_the_next() {
        let mut entries = schedule(&[
            reminder("later", 90.0),
            reminder("second", 20.0),
            reminder("next", 50.0),
            reminder("first", 10.0),
        ]);
        let (due, next) = take_due(&mut entries, 20.0);
        assert_eq!(ids(&due), ["first", "second"]);
        assert_eq!(next, Some(50.0));

        // Not fired again while they are being shown.
        let (due, next) = take_due(&mut entries, 21.0);
        assert!(due.is_empty());
        assert_eq!(next, Some(50.0));

        let (due, next) = take_due(&mut entries, 100.0);
        assert_eq!(ids(&due), ["next", "later"]);
        assert_eq!(next, None);
    }

    #[test]
    fn a_reminder_being_shown_is_not_shown_twice() {
        let shown = reminder("a", 10.0);
        let mut entries = schedule(std::slice::from_ref(&shown));
        take_due(&mut entries, 10.0);

        // A schedule computed just before it fired still lists it.
        // Late by now, so its text changed.
        let late = Reminder {
            body: "Was due 3:30 PM".into(),
            ..shown.clone()
        };
        replace(&mut entries, &HashMap::new(), vec![late.clone()]);
        assert!(take_due(&mut entries, 11.0).0.is_empty());

        finish(&mut entries, &shown);
        assert!(entries.is_empty());

        // Listed again after it was shown, until the database knows.
        let sent = HashMap::from([(shown.id.clone(), shown.at_ms)]);
        replace(&mut entries, &sent, vec![late]);
        assert!(entries.is_empty());
        // A new time for the same note does go out.
        replace(&mut entries, &sent, vec![reminder("a", 60.0)]);
        assert_eq!(ids(&take_due(&mut entries, 60.0).0), ["a"]);
    }

    #[test]
    fn a_reminder_snoozed_while_being_shown_waits_for_its_new_time() {
        let shown = reminder("a", 10.0);
        let mut entries = schedule(std::slice::from_ref(&shown));
        take_due(&mut entries, 10.0);

        replace(&mut entries, &HashMap::new(), vec![reminder("a", 60.0)]);
        finish(&mut entries, &shown);
        assert_eq!(take_due(&mut entries, 11.0), (Vec::new(), Some(60.0)));
        assert_eq!(ids(&take_due(&mut entries, 60.0).0), ["a"]);
    }

    #[test]
    fn sleeps_until_the_reminder_but_checks_the_clock_regularly() {
        assert_eq!(sleep_for(1_500.0, 1_000.0), Duration::from_millis(500));
        assert_eq!(sleep_for(500.0, 1_000.0), Duration::ZERO);
        assert_eq!(sleep_for(1e12, 0.0), MAX_SLEEP);
    }

    #[test]
    fn events_wait_until_their_window_listens() {
        let item = |window: &str, id: &str| Waiting {
            window: window.into(),
            event: OPEN_NOTE_EVENT,
            payload: id.into(),
        };
        let mut inbox = InboxState::default();
        assert_eq!(inbox.pass(item("main", "a")), None);
        assert_eq!(inbox.pass(item("capture", "b")), None);
        assert_eq!(inbox.open("main"), [item("main", "a")]);
        assert_eq!(inbox.pass(item("main", "c")), Some(item("main", "c")));
        assert_eq!(inbox.open("main"), []);
        assert_eq!(inbox.open("capture"), [item("capture", "b")]);
    }
}
