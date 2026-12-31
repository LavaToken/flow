import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelStatus } from "../enrichment/status";
import { onModelStatus, requestModelCheck } from "../enrichment/statusBridge";
import { notifyNotesChanged } from "../capture/bridge";
import {
  notificationStatus,
  openNotificationSettings,
  requestNotifications,
} from "../notifications/bridge";
import type { NotificationStatus } from "../notifications/status";

/** Least time between two checks when the window keeps gaining focus (ms). */
const CHECK_MS = 5_000;

/**
 * What would quietly keep flow from working: no model, or reminders turned off.
 * Read when the window opens or gains focus (back from System Settings, or after
 * starting Ollama); never polled.
 */
export function useHealth() {
  const [model, setModel] = useState<ModelStatus | null>(null);
  const [notifications, setNotifications] = useState<NotificationStatus | null>(null);
  const checked = useRef(-Infinity);

  useEffect(() => {
    const stop = onModelStatus(setModel);
    const check = () => {
      if (performance.now() - checked.current < CHECK_MS) return;
      checked.current = performance.now();
      requestModelCheck();
      notificationStatus().then(setNotifications, (err: unknown) => {
        console.warn("flow: could not read notification settings", err);
      });
    };
    check();
    window.addEventListener("focus", check);
    return () => {
      stop();
      window.removeEventListener("focus", check);
    };
  }, []);

  const permission = notifications?.permission;
  const turnOnReminders = useCallback(async () => {
    // macOS asks only once; after that it is a switch in System Settings.
    if (permission === "not_determined") {
      setNotifications(await requestNotifications());
      // Reminders missed while they were off go out now.
      notifyNotesChanged();
    } else {
      checked.current = -Infinity;
      await openNotificationSettings();
    }
  }, [permission]);

  return {
    modelStatus: model,
    remindersOff: permission === "denied" || permission === "not_determined",
    turnOnReminders,
  };
}
