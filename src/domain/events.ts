/** Sent (by the capture window) after a note is saved or enriched; the main window reloads. */
export const NOTES_CHANGED_EVENT = "notes://changed";

/** Sent by the settings view after it saves; enrichment and the main window reread settings. */
export const SETTINGS_CHANGED_EVENT = "settings://changed";

/** Sent (by Rust, from the tray) to the main window to show its settings view. */
export const OPEN_SETTINGS_EVENT = "settings://open";
