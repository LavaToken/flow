import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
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
import { tauriDriver, warmUp } from "./db/tauriDriver";
import { onModelCheckRequested, reportModelStatus } from "./enrichment/statusBridge";
import { MainApp } from "./main-window/MainApp";
import { onNotesChanged } from "./main-window/bridge";
import { createPendingDeletes } from "./main-window/pendingDeletes";
import { cropOut, expandMini, fitMiniHeight, onMiniShown } from "./mini/bridge";
import { MiniWindow } from "./mini/MiniWindow";
import { createNotesService } from "./notes/service";
import {
  notificationsReady,
  onDoneRequested,
  onNotificationFired,
  onSnoozeRequested,
  setNotificationSchedule,
} from "./notifications/bridge";
import { DIGEST_ID, digestSettings } from "./notifications/digest";
import { createSyncReminders } from "./notifications/schedule";
import { onSettingsChanged } from "./settings/bridge";
import { watchForUpdates } from "./update/install";

const notes = createNotesRepository(tauriDriver);
const threads = createThreadsRepository(tauriDriver);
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

/** Reads dates out of text. Loaded lazily so chrono doesn't slow a window down. */
const loadReader = () => import("./llm/title").then(({ readText }) => readText);

const service = createNotesService({
  notes,
  threads,
  loadReader,
  // Enrichment runs in the capture window.
  enqueue: (id) => {
    if (isCapture) void enrichment.then((e) => e?.enqueue(id));
    else notifyNoteSaved(id);
  },
  // Every window hears this one; the capture window also updates the reminders.
  changed: notifyNotesChanged,
});

/** What the live date preview needs: the date in what is being typed right now. */
async function readNow(text: string) {
  const read = await loadReader();
  return read(text, new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
}

// Reminders and the next daily digest are recomputed from the database after
// every change; the Rust side keeps the timers (see src-tauri/src/notifications.rs).
// Only the capture window does this: it lives as long as the app.
const syncReminders = createSyncReminders({
  listNotes: () => notes.list(),
  listThreads: () => threads.list(),
  setSchedule: setNotificationSchedule,
  digest: readDigest,
});

/** Dates for notes from before flow read them without a model, once per launch. */
const caughtUp = isCapture
  ? service.catchUp().catch((err: unknown) => {
      console.warn("flow: could not read the dates of older notes", err);
    })
  : Promise.resolve();

if (isCapture) {
  warmUp();
  // Restore reminders on startup.
  void caughtUp.then(syncReminders);
  // Any window changed notes (a new one, an import, an edit): bring reminders up to date.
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
  ? caughtUp
      .then(() =>
        Promise.all([
          import("./enrichment/start"),
          import("./enrichment/bridge"),
          import("./enrichment/ollama"),
        ]),
      )
      .then(([{ startEnrichment }, bridge, { detectOllama }]) =>
        startEnrichment({
          notes,
          loadLlmEnv: bridge.loadLlmEnv,
          createSettings: bridge.createSettings,
          detectOllama: () => detectOllama(),
          appleAvailability: bridge.appleAvailability,
          appleRespond: bridge.appleRespond,
          onChange: notifyNotesChanged,
          onStatus: reportModelStatus,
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
  // The main window asks after a model: look again if there was none.
  onModelCheckRequested(() => {
    void enrichment.then(async (e) => {
      await e?.recheck();
      if (e) reportModelStatus(e.status);
    });
  });
  // Buttons on a banner. The capture window owns the schedule.
  const failed = (what: string) => (err: unknown) => console.warn(`flow: could not ${what}`, err);
  onSnoozeRequested((id, option) => {
    service.snooze(id, option).catch(failed(`snooze ${id}`));
  });
  onDoneRequested((id) => {
    service.finish(id).catch(failed(`mark ${id} done`));
  });
  // One went out: don't send it again, and schedule the next digest.
  onNotificationFired((id) => {
    syncReminders.fired(id);
    const marked = id === DIGEST_ID ? Promise.resolve() : notes.markReminded(id);
    void marked.catch(failed(`remember the reminder of ${id}`)).then(syncReminders);
  });
  notificationsReady();
  // Notes typed into the main window's own field: enrich them here too.
  onNoteSaved((id) => void enrichment.then((e) => e?.enqueue(id)));
}

// Deletes whose undo window was cut short by quitting happen now.
const pendingDeletes = createPendingDeletes(localStorage);
const deletesDone =
  isCapture || isMini
    ? Promise.resolve()
    : Promise.all(
        pendingDeletes.list().map((id) =>
          service.deleteNote(id).then(
            () => pendingDeletes.remove(id),
            (err: unknown) => console.warn(`flow: could not finish deleting ${id}`, err),
          ),
        ),
      );

/** Clears notes archived more than 30 days ago, then lists the rest. */
async function loadNotes() {
  await deletesDone;
  try {
    await notes.purgeArchived();
  } catch (err) {
    console.warn("flow: could not clear old archived notes", err);
  }
  return notes.list();
}

// Tell the other windows (and the reminder schedule) a while after the last
// keystroke in a thread, not on every save.
let threadNotice: ReturnType<typeof setTimeout> | null = null;
async function saveThread(noteId: string, body: string, base: string) {
  const saved = await service.saveThread(noteId, body, base);
  if (body !== base) {
    if (threadNotice) clearTimeout(threadNotice);
    threadNotice = setTimeout(() => {
      threadNotice = null;
      notifyNotesChanged();
    }, 1500);
  }
  return saved;
}

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

root.render(
  <React.StrictMode>
    {isCapture ? (
      <CaptureWindow
        save={service.saveNote}
        hide={hideCapture}
        onShown={onCaptureShown}
        threadTarget={service.threadLabel}
        readWhen={readNow}
      />
    ) : isMini ? (
      <MiniWindow
        loadNotes={() => notes.list()}
        setStatus={service.setStatus}
        onNotesChanged={onNotesChanged}
        onShown={onMiniShown}
        expand={() => void expandMini()}
        snooze={(id, until) => service.setDetails(id, { snoozed_until: until })}
        fitHeight={fitMiniHeight}
        loadThreads={() => threads.list()}
        saveThread={saveThread}
      />
    ) : (
      <MainApp
        loadNotes={loadNotes}
        setStatus={service.setStatus}
        deleteNote={service.deleteNote}
        pendingDeletes={pendingDeletes}
        addNote={service.saveNote}
        setDetails={service.setDetails}
        onNotesChanged={onNotesChanged}
        cropOut={() => void cropOut()}
        loadThreads={() => threads.list()}
        saveThread={saveThread}
        rewordLinked={service.rewordLinked}
        markPrompted={(id) => threads.markPrompted(id)}
        createNote={service.createNote}
        retryNote={notifyNoteSaved}
        readWhen={readNow}
      />
    )}
  </React.StrictMode>,
);
