//! Due-time reminders. The frontend computes the full list (see
//! src/notifications/schedule.ts) and replaces the schedule with
//! `set_notification_schedule`; this module keeps one timer per note and shows
//! a native notification when it fires. Timers live here rather than in JS
//! because macOS throttles timers in hidden webviews.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_notification::NotificationExt;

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
        match app
            .notification()
            .builder()
            .title(&reminder.title)
            .body(&reminder.body)
            .show()
        {
            Ok(()) => eprintln!("flow: showed reminder {}", reminder.id),
            Err(err) => eprintln!("flow: failed to show reminder {}: {err}", reminder.id),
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

#[cfg(test)]
mod tests {
    use super::*;

    fn reminder(id: &str, at_ms: f64) -> Reminder {
        Reminder {
            id: id.into(),
            at_ms,
            title: format!("Title {id}"),
            body: "Due 3:30 PM".into(),
        }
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
