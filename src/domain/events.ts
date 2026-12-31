/** Sent (by the capture window) after a note is saved or enriched; the main window reloads. */
export const NOTES_CHANGED_EVENT = "notes://changed";

/** Sent by the settings view after it saves; enrichment and the main window reread settings. */
export const SETTINGS_CHANGED_EVENT = "settings://changed";

/** Sent (by Rust, from the tray) to the main window to show its settings view. */
export const OPEN_SETTINGS_EVENT = "settings://open";

/**
 * Sent by the main window after it saves a note from its own field, with the note's
 * id; the capture window (where enrichment runs) queues it.
 */
export const NOTE_SAVED_EVENT = "notes://saved";

/** Sent (by Rust) to the crop-out window each time it is shown; it reloads. */
export const MINI_SHOWN_EVENT = "mini://shown";

/** Sent (by Rust) to the main window with a note id when the user clicks its reminder. */
export const OPEN_NOTE_EVENT = "notes://open";

/**
 * Sent (by Rust) to the capture window when a snooze button on a reminder banner
 * is pressed, with `{ id, option }` (option: see src/domain/snooze.ts).
 */
export const SNOOZE_EVENT = "notes://snooze";

/** Sent (by Rust) to the capture window with a notification's id after it fires. */
export const NOTIFICATION_FIRED_EVENT = "notifications://fired";

/** Sent (by Rust) to the capture window with a note id when Done is pressed on its banner. */
export const DONE_EVENT = "notes://done";

/** Sent by the capture window when whether notes can be sorted changes (src/enrichment/status.ts). */
export const MODEL_STATUS_EVENT = "model://status";

/** Asks the capture window to look for a model again and send MODEL_STATUS_EVENT. */
export const MODEL_CHECK_EVENT = "model://check";
