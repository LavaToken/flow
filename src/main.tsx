import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { NoteStatus } from "./domain/note";
import type { NoteDetails } from "./db/notes";
import { CaptureWindow } from "./capture/CaptureWindow";
import {
  hideCapture,
  notifyNoteSaved,
  notifyNotesChanged,
  onCaptureShown,
  onNoteSaved,
} from "./capture/bridge";
import { createNotesRepository } from "./db/notes";
import { tauriDriver, warmUp } from "./db/tauriDriver";
import { MainApp } from "./main-window/MainApp";
import { onNotesChanged } from "./main-window/bridge";
import { cropOut, expandMini, fitMiniHeight, onMiniShown } from "./mini/bridge";
import { MiniWindow } from "./mini/MiniWindow";
import { setNotificationSchedule } from "./notifications/bridge";
import { createSyncReminders } from "./notifications/schedule";
import { onSettingsChanged } from "./settings/bridge";
import { watchForUpdates } from "./update/install";

const notes = createNotesRepository(tauriDriver);
const label = getCurrentWindow().label;
const isCapture = label === "capture";
const isMini = label === "mini";
document.documentElement.dataset.window = label;
// macOS draws real glass behind the capture bar, so it can use a lighter tint.
document.documentElement.dataset.platform = /Mac/.test(navigator.userAgent) ? "mac" : "other";

// Reminders are recomputed from the database after every change; the Rust
// side keeps the timers (see src-tauri/src/notifications.rs).
const syncReminders = createSyncReminders({
  listNotes: () => notes.list(),
  setSchedule: setNotificationSchedule,
});

function onNoteChanged() {
  notifyNotesChanged();
  void syncReminders();
}

if (isCapture) {
  warmUp();
  // Restore reminders on startup. The capture window lives as long as the app.
  void syncReminders();
  // One quiet update check. The new version starts on the next launch.
  void import("@tauri-apps/plugin-updater")
    .then(({ check }) => watchForUpdates(check))
    .catch((err: unknown) => {
      console.warn(`flow update: ${err instanceof Error ? err.message : String(err)}`);
    });
}

// Enrichment runs in the capture window, which lives as long as the app.
// Loaded lazily so the LLM code doesn't slow the window down.
const enrichment = isCapture
  ? Promise.all([
      import("./enrichment/start"),
      import("./enrichment/bridge"),
      import("./enrichment/ollama"),
    ])
      .then(([{ startEnrichment }, bridge, { detectOllama }]) =>
        startEnrichment({
          notes,
          loadLlmEnv: bridge.loadLlmEnv,
          createSettings: bridge.createSettings,
          detectOllama: () => detectOllama(),
          appleAvailability: bridge.appleAvailability,
          appleRespond: bridge.appleRespond,
          onChange: onNoteChanged,
        }),
      )
      .catch((err: unknown) => {
        console.error("flow enrichment: failed to start", err);
        return null;
      })
  : Promise.resolve(null);

// Settings were saved (in the main window): switch provider without a restart.
if (isCapture) {
  onSettingsChanged(() => void enrichment.then((e) => e?.reload()));
}

// Notes typed into the main window's own field: enrich them here too.
if (isCapture) {
  onNoteSaved((id) => void enrichment.then((e) => e?.enqueue(id)));
}

/** Saves a note typed in this window and queues it for enrichment (same path in both windows). */
async function saveNote(text: string) {
  const note = await notes.create(text);
  notifyNotesChanged();
  if (isCapture) void enrichment.then((e) => e?.enqueue(note.id));
  else notifyNoteSaved(note.id);
  return note;
}

/** Clears notes archived more than 30 days ago, then lists the rest. */
async function loadNotes() {
  try {
    await notes.purgeArchived();
  } catch (err) {
    console.warn("flow: could not clear old archived notes", err);
  }
  return notes.list();
}
async function deleteNote(id: string) {
  await notes.deleteArchived(id);
}
async function setNoteStatus(id: string, status: NoteStatus) {
  await notes.setStatus(id, status);
  // The other list (main or crop-out) reloads when it is next shown; tell it now too.
  notifyNotesChanged();
  void syncReminders();
}
async function setNoteDetails(id: string, details: NoteDetails) {
  await notes.setDetails(id, details);
  void syncReminders();
}

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

root.render(
  <React.StrictMode>
    {isCapture ? (
      <CaptureWindow save={saveNote} hide={hideCapture} onShown={onCaptureShown} />
    ) : isMini ? (
      <MiniWindow
        loadNotes={() => notes.list()}
        setStatus={setNoteStatus}
        onNotesChanged={onNotesChanged}
        onShown={onMiniShown}
        expand={() => void expandMini()}
        fitHeight={fitMiniHeight}
      />
    ) : (
      <MainApp
        loadNotes={loadNotes}
        setStatus={setNoteStatus}
        deleteNote={deleteNote}
        addNote={saveNote}
        setDetails={setNoteDetails}
        onNotesChanged={onNotesChanged}
        cropOut={() => void cropOut()}
      />
    )}
  </React.StrictMode>,
);
