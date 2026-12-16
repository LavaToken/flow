import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { OPEN_NOTE_EVENT } from "../domain/events";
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

/** Calls `callback` with the note id of each reminder the user clicks. Returns an unsubscribe function. */
export function onOpenNoteRequested(callback: (id: string) => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void listen<string>(OPEN_NOTE_EVENT, ({ payload }) => callback(payload)).then((u) => {
    if (disposed) u();
    else unlisten = u;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}
