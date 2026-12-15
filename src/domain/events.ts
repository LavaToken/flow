/** Sent (by the capture window) after a note is saved or enriched; the main window reloads. */
export const NOTES_CHANGED_EVENT = "notes://changed";

/** Sent by the settings window after it saves; enrichment and the main window reread settings. */
export const SETTINGS_CHANGED_EVENT = "settings://changed";

/** Sent (by Rust) when the settings window is opened, so it rereads settings. */
export const SETTINGS_SHOWN_EVENT = "settings://shown";
