/** Whether flow may show notifications, and how. Mirrors `NotificationStatus` in notifications.rs. */
export interface NotificationStatus {
  /** `unsupported`: not a bundled macOS app (dev builds, other OSes); the plugin shows them. */
  permission: "granted" | "denied" | "not_determined" | "unsupported";
  /** What the user picked in System Settings › Notifications. */
  style: "banner" | "alert" | "none" | "unknown";
}

export interface StatusDescription {
  /** Short state, e.g. "On" or "Off". */
  label: string;
  /** One sentence on what that means. */
  note: string;
  /** What the button does: ask for permission, open System Settings, or nothing. */
  action: "request" | "open-settings" | null;
  /** Whether a test notification would show. */
  canTest: boolean;
}

/** What the settings view says about `status`. */
export function describeNotificationStatus(status: NotificationStatus): StatusDescription {
  switch (status.permission) {
    case "unsupported":
      return {
        label: "System",
        note: "Reminders use your system's notifications. In development builds on a Mac they come from Terminal.",
        action: null,
        canTest: true,
      };
    case "not_determined":
      return {
        label: "Not set up",
        note: "flow will ask the first time a note has a due time.",
        action: "request",
        canTest: false,
      };
    case "denied":
      return {
        label: "Off",
        note: "Turn on notifications for flow in System Settings to get reminders.",
        action: "open-settings",
        canTest: false,
      };
    case "granted":
      if (status.style === "alert") {
        return {
          label: "On, as alerts",
          note: "Reminders stay until you close them. Pick Banners in System Settings for ones that slide away.",
          action: "open-settings",
          canTest: true,
        };
      }
      if (status.style === "none") {
        return {
          label: "Notification Center only",
          note: "Banners are off for flow, so reminders wait in Notification Center. Pick Banners in System Settings.",
          action: "open-settings",
          canTest: true,
        };
      }
      return {
        label: "On",
        note: "Reminders show as banners when a note is due, even while flow is in front.",
        action: null,
        canTest: true,
      };
  }
}
