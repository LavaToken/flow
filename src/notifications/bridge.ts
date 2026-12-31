import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  DONE_EVENT,
  NOTIFICATION_FIRED_EVENT,
  OPEN_NOTE_EVENT,
  SNOOZE_EVENT,
} from "../domain/events";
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

/** The listeners being attached (see `notificationsReady`). */
const attaching: Promise<unknown>[] = [];

/** Listens for `event`; returns an unsubscribe function, safe to call before the listener attaches. */
function subscribe(event: string, callback: (payload: unknown) => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  attaching.push(
    listen(event, ({ payload }) => callback(payload)).then((u) => {
      if (disposed) u();
      else unlisten = u;
    }),
  );
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/**
 * Call once this window listens for everything it wants: Rust then hands over the
 * banner clicks and buttons that came in before (one of them may have launched flow).
 */
export function notificationsReady(): void {
  Promise.all(attaching)
    .then(() => invoke("notifications_ready"))
    .catch((err: unknown) => {
      console.warn("flow: could not listen for notifications", err);
    });
}

/** Calls `callback` with the note id of each reminder the user clicks. Returns an unsubscribe function. */
export function onOpenNoteRequested(callback: (id: string) => void): () => void {
  const stop = subscribe(OPEN_NOTE_EVENT, (id) => {
    if (typeof id === "string") callback(id);
  });
  notificationsReady();
  return stop;
}

/** Calls `callback` with the note id when Done is pressed on a banner. Returns an unsubscribe function. */
export function onDoneRequested(callback: (id: string) => void): () => void {
  return subscribe(DONE_EVENT, (id) => {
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
