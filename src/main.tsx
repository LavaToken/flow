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
  onNotesChangedEvent,
} from "./capture/bridge";
import { createNotesRepository } from "./db/notes";
import { createThreadsRepository } from "./db/threads";
import { appendBullet, matchThreadTarget, parseThreadCapture } from "./threads/capture";
import { templateFor } from "./threads/templates";
import { noteLabel } from "./main-window/groups";
import { tauriDriver, warmUp } from "./db/tauriDriver";
import { MainApp } from "./main-window/MainApp";
import { onNotesChanged } from "./main-window/bridge";
import { cropOut, expandMini, fitMiniHeight, onMiniShown } from "./mini/bridge";
import { MiniWindow } from "./mini/MiniWindow";
import {
  onNotificationFired,
  onSnoozeRequested,
  setNotificationSchedule,
} from "./notifications/bridge";
import { DIGEST_ID, digestSettings } from "./notifications/digest";
import { snoozeUntil } from "./domain/snooze";
import { createSyncReminders } from "./notifications/schedule";
import { nextOccurrence } from "./domain/recurrence";
import { onSettingsChanged } from "./settings/bridge";
import { watchForUpdates } from "./update/install";

const notes = createNotesRepository(tauriDriver);
const threads = createThreadsRepository(tauriDriver);
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const label = getCurrentWindow().label;
const isCapture = label === "capture";
const isMini = label === "mini";
document.documentElement.dataset.window = label;
// macOS draws real glass behind the capture bar, so it can use a lighter tint.
document.documentElement.dataset.platform = /Mac/.test(navigator.userAgent) ? "mac" : "other";

/** Digest settings from settings.json (the parser loads lazily, like the LLM code). */
async function readDigest() {
  const [{ loadLlmEnv }, { parseSettings }] = await Promise.all([
    import("./enrichment/bridge"),
    import("./enrichment/settings"),
  ]);
  const { settings } = await loadLlmEnv();
  return digestSettings(settings === null ? {} : parseSettings(settings));
}

// Reminders and the next daily digest are recomputed from the database after
// every change; the Rust side keeps the timers (see src-tauri/src/notifications.rs).
const syncReminders = createSyncReminders({
  listNotes: () => notes.list(),
  listThreads: () => threads.list(),
  setSchedule: setNotificationSchedule,
  digest: readDigest,
});

function onNoteChanged() {
  notifyNotesChanged();
  void syncReminders();
}

if (isCapture) {
  warmUp();
  // Restore reminders on startup. The capture window lives as long as the app.
  void syncReminders();
  // Any window changed notes (an import, an edit): bring reminders up to date.
  onNotesChangedEvent(() => void syncReminders());
  // A backup of every note, at most one a day (see src-tauri/src/backup.rs).
  void Promise.all([import("./data/actions"), import("./data/bridge")])
    .then(([{ createDataActions }, { writeBackup, saveExport }]) =>
      createDataActions({
        listNotes: () => notes.list(),
        importNotes: (incoming) => notes.importNotes(incoming),
        listThreads: () => threads.list(),
        importThreads: (incoming) => threads.importThreads(incoming),
        writeBackup,
        saveExport,
      }).autoBackup(),
    )
    .catch((err: unknown) => {
      console.warn("flow: could not back up notes", err);
    });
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

// Settings were saved (in the main window): switch provider without a restart,
// and move the digest.
if (isCapture) {
  onSettingsChanged(() => {
    void enrichment.then((e) => e?.reload());
    void syncReminders();
  });
  // A snooze button on a banner. The capture window owns the schedule.
  onSnoozeRequested((id, option) => {
    const until = snoozeUntil(option, new Date(), timeZone()).toISOString();
    notes.setDetails(id, { snoozed_until: until }).then(onNoteChanged, (err: unknown) => {
      console.warn(`flow: could not snooze ${id}`, err);
    });
  });
  // The digest went out: schedule tomorrow's.
  onNotificationFired((id) => {
    if (id === DIGEST_ID) void syncReminders();
  });
}

// Notes typed into the main window's own field: enrich them here too.
if (isCapture) {
  onNoteSaved((id) => void enrichment.then((e) => e?.enqueue(id)));
}

/** The open reminder "for Sam meeting: …" points at, or null (see threads/capture.ts). */
async function threadTargetOf(text: string) {
  const capture = parseThreadCapture(text);
  if (!capture) return null;
  const target = matchThreadTarget(await notes.list(), capture.target);
  return target ? { note: target, line: capture.text } : null;
}

/** The label of the reminder whose thread `text` would go to, for the capture bar. */
async function threadLabel(text: string) {
  const target = await threadTargetOf(text);
  return target ? noteLabel(target.note) : null;
}

/**
 * Saves what was typed in the capture bar or the main window's field. "for Sam
 * meeting: ask about budget" adds a line to that reminder's thread when exactly
 * one open reminder matches; anything else becomes a note.
 */
async function saveNote(text: string) {
  const target = await threadTargetOf(text);
  if (target) {
    const thread = await threads.get(target.note.id);
    const body = thread && thread.body.trim() !== "" ? thread.body : templateFor(target.note);
    await threads.save(target.note.id, appendBullet(body, target.line));
    notifyNotesChanged();
    void syncReminders();
    return target.note;
  }
  return createNote(text);
}

/** Saves a note and queues it for enrichment (same path in both windows). */
async function createNote(text: string) {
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
/** Deletes a note for good; an open one also leaves the crop-out window and the reminders. */
async function deleteNote(id: string) {
  await notes.deleteNote(id);
  onNoteChanged();
}
/**
 * Ticks or reopens a note. Ticking a repeating note archives it and adds the
 * next one: resolves to that note's id (for undo).
 */
async function setNoteStatus(id: string, status: NoteStatus, doneAt?: string) {
  let nextId: string | null = null;
  const note = status === "done" ? await notes.get(id) : null;
  const now = new Date();
  const next = note ? nextOccurrence(note, now, timeZone()) : null;
  if (note?.status === "open" && next) {
    nextId = (await notes.completeRecurring(id, next, now))?.id ?? null;
  } else {
    await notes.setStatus(id, status, doneAt === undefined ? now : new Date(doneAt));
  }
  // The other list (main or crop-out) reloads when it is next shown; tell it now too.
  notifyNotesChanged();
  void syncReminders();
  return nextId;
}
async function undoRepeat(id: string, nextId: string) {
  await notes.undoRecurring(id, nextId);
  notifyNotesChanged();
  void syncReminders();
}
// Tell the other windows (and the reminder schedule) a while after the last
// keystroke in a thread, not on every save.
let threadNotice: ReturnType<typeof setTimeout> | null = null;
async function saveThread(noteId: string, body: string) {
  await threads.save(noteId, body);
  if (threadNotice) clearTimeout(threadNotice);
  threadNotice = setTimeout(() => {
    threadNotice = null;
    notifyNotesChanged();
    void syncReminders();
  }, 1500);
}
async function setNoteDetails(id: string, details: NoteDetails) {
  await notes.setDetails(id, details);
  void syncReminders();
}

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

root.render(
  <React.StrictMode>
    {isCapture ? (
      <CaptureWindow
        save={saveNote}
        hide={hideCapture}
        onShown={onCaptureShown}
        threadTarget={threadLabel}
      />
    ) : isMini ? (
      <MiniWindow
        loadNotes={() => notes.list()}
        setStatus={setNoteStatus}
        onNotesChanged={onNotesChanged}
        onShown={onMiniShown}
        expand={() => void expandMini()}
        snooze={(id, until) => notes.setDetails(id, { snoozed_until: until }).then(onNoteChanged)}
        fitHeight={fitMiniHeight}
        loadThreads={() => threads.list()}
        saveThread={saveThread}
      />
    ) : (
      <MainApp
        loadNotes={loadNotes}
        setStatus={setNoteStatus}
        undoRepeat={undoRepeat}
        deleteNote={deleteNote}
        addNote={saveNote}
        setDetails={setNoteDetails}
        onNotesChanged={onNotesChanged}
        cropOut={() => void cropOut()}
        loadThreads={() => threads.list()}
        saveThread={saveThread}
        markPrompted={(id) => threads.markPrompted(id)}
        createNote={createNote}
      />
    )}
  </React.StrictMode>,
);
