import { invoke } from "@tauri-apps/api/core";
import type { Reminder } from "./schedule";

/** Replaces the native reminder schedule (see src-tauri/src/notifications.rs). */
export function setNotificationSchedule(reminders: Reminder[]): Promise<void> {
  return invoke("set_notification_schedule", { reminders });
}
