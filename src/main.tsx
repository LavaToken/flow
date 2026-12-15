import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { NoteStatus } from "./domain/note";
import { CaptureWindow } from "./capture/CaptureWindow";
import { hideCapture, notifyNotesChanged, onCaptureShown } from "./capture/bridge";
import { createNotesRepository } from "./db/notes";
import { tauriDriver, warmUp } from "./db/tauriDriver";
import { MainWindow } from "./main-window/MainWindow";
import { onNotesChanged } from "./main-window/bridge";
import { setNotificationSchedule } from "./notifications/bridge";
import { createSyncReminders } from "./notifications/schedule";

const notes = createNotesRepository(tauriDriver);
const label = getCurrentWindow().label;
const isCapture = label === "capture";
document.documentElement.dataset.window = label;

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
}

// Enrichment runs in the capture window, which lives as long as the app.
// Loaded lazily so the LLM code doesn't slow the window down.
const enrichment = isCapture
  ? Promise.all([
      import("./enrichment/start"),
      import("./enrichment/bridge"),
      import("./enrichment/ollama"),
    ])
      .then(([{ startEnrichment }, { loadLlmEnv, createSettings }, { detectOllama }]) =>
        startEnrichment({
          notes,
          loadLlmEnv,
          createSettings,
          detectOllama: () => detectOllama(),
          onChange: onNoteChanged,
        }),
      )
      .catch((err: unknown) => {
        console.error("flow enrichment: failed to start", err);
        return null;
      })
  : Promise.resolve(null);

async function saveNote(text: string) {
  const note = await notes.create(text);
  notifyNotesChanged();
  void enrichment.then((queue) => queue?.enqueue(note.id));
  return note;
}

const loadNotes = () => notes.list();
async function setNoteStatus(id: string, status: NoteStatus) {
  await notes.setStatus(id, status);
  void syncReminders();
}
async function setNoteTitle(id: string, title: string) {
  await notes.setTitle(id, title);
  void syncReminders();
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isCapture ? (
      <CaptureWindow save={saveNote} hide={hideCapture} onShown={onCaptureShown} />
    ) : (
      <MainWindow
        loadNotes={loadNotes}
        setStatus={setNoteStatus}
        setTitle={setNoteTitle}
        onNotesChanged={onNotesChanged}
      />
    )}
  </React.StrictMode>,
);
