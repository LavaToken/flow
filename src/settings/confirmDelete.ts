import type { Settings } from "../enrichment/settings";

/** Whether deleting an open note asks first (on unless turned off). */
export function confirmDeleteSetting(settings: Settings): boolean {
  return settings.notes?.confirm_delete ?? true;
}

/** `settings` with the prompt on or off, everything else kept. The default isn't written. */
export function withConfirmDelete(settings: Settings, ask: boolean): Settings {
  const notes = { ...settings.notes };
  if (ask) delete notes.confirm_delete;
  else notes.confirm_delete = false;
  const next: Settings = { ...settings };
  if (Object.keys(notes).length > 0) next.notes = notes;
  else delete next.notes;
  return next;
}
