import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { NOTIFICATION_FIRED_EVENT, OPEN_NOTE_EVENT, SNOOZE_EVENT } from "../domain/events";
import { isSnoozeOption, type SnoozeOption } from "../domain/snooze";
import type { Reminder } from "./schedule";
import type { NotificationStatus } from "./status";

/** Replaces the native reminder schedule (see src-tauri/src/notifications.rs). */
export function setNotificationSchedule(reminders: Reminder[]): Promise<void> {
  return invoke("set_notification_schedule", { reminders });
}

export function notificationStatus(): Promise<NotificationStatus> {
  return invoke<NotificationStatus>("notification_status");
}

/** Asks for permission (macOS prompts only once), then reports the status. */
export function requestNotifications(): Promise<NotificationStatus> {
  return invoke<NotificationStatus>("request_notifications");
}

/** Opens System Settings › Notifications at flow. */
export function openNotificationSettings(): Promise<void> {
  return invoke("open_notification_settings");
}

/** Shows a sample reminder now. */
export function sendTestNotification(): Promise<void> {
  return invoke("send_test_notification");
}

/** Listens for `event`; returns an unsubscribe function, safe to call before the listener attaches. */
function subscribe(event: string, callback: (payload: unknown) => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void listen(event, ({ payload }) => callback(payload)).then((u) => {
    if (disposed) u();
    else unlisten = u;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/** Calls `callback` with the note id of each reminder the user clicks. Returns an unsubscribe function. */
export function onOpenNoteRequested(callback: (id: string) => void): () => void {
  return subscribe(OPEN_NOTE_EVENT, (id) => {
    if (typeof id === "string") callback(id);
  });
}

/** Calls `callback` for each snooze button pressed on a banner. Returns an unsubscribe function. */
export function onSnoozeRequested(
  callback: (id: string, option: SnoozeOption) => void,
): () => void {
  return subscribe(SNOOZE_EVENT, (payload) => {
    const { id, option } = (payload ?? {}) as { id?: unknown; option?: unknown };
    if (typeof id === "string" && isSnoozeOption(option)) callback(id, option);
  });
}

/** Calls `callback` with the id of each notification after it fires. Returns an unsubscribe function. */
export function onNotificationFired(callback: (id: string) => void): () => void {
  return subscribe(NOTIFICATION_FIRED_EVENT, (id) => {
    if (typeof id === "string") callback(id);
  });
}
