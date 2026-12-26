import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import type { NoteDetails } from "../db/notes";
import { RECURRENCE_LABELS, type Note, type NoteStatus } from "../domain/note";
import { formatSnooze, snoozedUntil, snoozeUntil, type SnoozeOption } from "../domain/snooze";
import type { Thread } from "../domain/thread";
import { DIGEST_ID } from "../notifications/digest";
import { plainText } from "../threads/blocks";
import { checkCounts, linkParents, shouldPromptNotes, threadsByNote } from "../threads/summary";
import "../threads/threads.css";
import { DEFAULT_HOTKEY, formatHotkey } from "../settings/hotkey";
import {
  applyDetails,
  describeDetails,
  dayInZone,
  detailsToSave,
  draftFromNote,
  inverseDetails,
  isDirty,
  withDayForTime,
  type DetailsDraft,
} from "./details";
import { ARCHIVE_DELAY_MS, archivedNotes } from "./archive";
import { ArchiveView } from "./ArchiveView";
import { filterCounts, filterNotes, threadSnippet, type QuickFilter } from "./filters";
import { dueLabel, groupNotes, isUnsorted, noteLabel } from "./groups";
import { LEAVE_MS, prefersReducedMotion, usePresence } from "./motion";
import { NewNote } from "./NewNote";
import { DeleteConfirm } from "./DeleteConfirm";
import { DoneControl } from "./DoneControl";
import { NotePanel } from "./NotePanel";
import { ThreadLayer } from "./ThreadLayer";
import { SearchBar } from "./SearchBar";
import { UNDO_TOAST_MS, useUndo, type UndoEntry } from "./undo";
import { UndoToast } from "./UndoToast";
import { UrgencyMark } from "./UrgencyMark";
import "./main-window.css";

export interface MainWindowProps {
  loadNotes: () => Promise<Note[]>;
  /**
   * Marking a note done archives it (after ARCHIVE_DELAY_MS in the list).
   * `doneAt` (ISO) keeps an earlier archive time when undo archives a note again.
   * Ticking a repeating note resolves to the id of the next one it added.
   */
  setStatus: (id: string, status: NoteStatus, doneAt?: string) => Promise<unknown>;
  /** Takes back ticking a repeating note: removes `nextId` and reopens `id`. */
  undoRepeat?: (id: string, nextId: string) => Promise<void>;
  /** Permanently deletes a note, open or archived. */
  deleteNote: (id: string) => Promise<void>;
  /** Ask before deleting an open note from its row. Default true. */
  confirmDelete?: boolean;
  /** Remembers "Don't remind me again" (`confirmDelete` turns false). */
  stopConfirmingDelete?: () => Promise<void>;
  /**
   * Saves a note typed into the field at the bottom, the same way as the capture
   * bar. Without it there is no field.
   */
  addNote?: (text: string) => Promise<unknown>;
  /** Saves edited derived fields. The raw text the user captured is never changed. */
  setDetails: (id: string, details: NoteDetails) => Promise<void>;
  /** Subscribes to "notes may have changed"; returns an unsubscribe function. */
  onNotesChanged: (callback: () => void) => () => void;
  /** IANA zone for due dates. Defaults to the system zone. */
  timeZone?: string;
  /** The capture hotkey in use (accelerator), or null if none is registered. */
  hotkey?: string | null;
  /**
   * The settings form, shown in this window over the list (gear button,
   * Cmd/Ctrl+,). Without it there is no settings button.
   */
  renderSettings?: () => ReactNode;
  /** Subscribes to "show settings" from outside (the tray); returns an unsubscribe function. */
  onSettingsRequested?: (callback: () => void) => () => void;
  /**
   * Swaps this window for the small always-on-top crop-out window. Without it
   * there is no crop-out button.
   */
  cropOut?: () => void;
  /**
   * Subscribes to "open this note" (a click on its reminder banner); returns an
   * unsubscribe function. The note is selected, with its details open.
   */
  onOpenNoteRequested?: (callback: (id: string) => void) => () => void;
  /**
   * Every thread (the notes page behind a reminder). Without it there are no
   * threads: no "+" on hover, no thread page.
   */
  loadThreads?: () => Promise<Thread[]>;
  /** Saves a thread's body (a blank body removes it). */
  saveThread?: (noteId: string, body: string) => Promise<void>;
  /** Records that the "Add notes?" prompt after an event was acted on. */
  markPrompted?: (noteId: string) => Promise<void>;
  /**
   * Saves a plain reminder (a thread checkbox that names a date); resolves to
   * its id. Without it, thread checkboxes stay checklist items.
   */
  createNote?: (text: string) => Promise<{ id: string }>;
}

interface Draft {
  id: string;
  values: DetailsDraft;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function isField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/**
 * Open notes grouped by domain; done notes are in the archive. A ticked note
 * stays for ARCHIVE_DELAY_MS (so a mistaken tick can be undone), then slides out. Keyboard: ↑/↓ or j/k to move, Space or x to mark
 * done/reopen, Enter or e (or a click on the text) to edit, Escape to close the
 * editor. Selecting a note opens its editor (title, due date and time, domain);
 * moving away saves it.
 */
export function MainWindow({
  loadNotes,
  setStatus,
  undoRepeat,
  deleteNote,
  confirmDelete = true,
  stopConfirmingDelete,
  addNote,
  setDetails,
  onNotesChanged,
  timeZone,
  hotkey = DEFAULT_HOTKEY,
  renderSettings,
  onSettingsRequested,
  cropOut,
  onOpenNoteRequested,
  loadThreads,
  saveThread,
  markPrompted,
  createNote,
}: MainWindowProps) {
  const shortcut = hotkey === null ? null : formatHotkey(hotkey);
  const tz = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Refs mirror state so callbacks (keys, blur, reloads) never act on stale values.
  const [notes, setNotesState] = useState<Note[] | null>(null);
  const notesRef = useRef<Note[] | null>(null);
  const setNotes = useCallback((next: Note[] | null) => {
    notesRef.current = next;
    setNotesState(next);
  }, []);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const setDraft = useCallback((next: Draft | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const selectedId = draft?.id ?? null;
  /** The note whose title is being edited in place, if any. */
  const [editingTitle, setEditingTitle] = useState<{ id: string; caret: number | null } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const onUndoError = useCallback((err: unknown) => {
    setError(`Couldn't undo: ${message(err)}`);
  }, []);
  const history = useUndo(onUndoError);
  const { push: pushUndo, forget: forgetUndo, undo: undoLast } = history;
  /** Notes deleted moments ago: hidden, and deleted for good when the undo window ends. */
  const [deleting, setDeleting] = useState<ReadonlySet<string>>(() => new Set());
  const deletes = useRef(
    new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>(),
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<QuickFilter | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settings = usePresence(settingsOpen);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archive = usePresence(archiveOpen);
  /** The thread page shown over the list, if any. `focusNotes`: opened from "Add notes?". */
  const [threadOpen, setThreadOpen] = useState<{ id: string; focusNotes: boolean } | null>(null);
  const threadPresence = usePresence(threadOpen !== null);
  /** The last thread opened: kept while the page fades out. */
  const [threadShown, setThreadShown] = useState<{ id: string; focusNotes: boolean } | null>(null);
  /** The open note whose trash icon was clicked, while the prompt asks. */
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const confirming =
    confirmingId === null
      ? undefined
      : notes?.find((n) => n.id === confirmingId && n.status === "open");
  const layerOpen = settingsOpen || archiveOpen || threadOpen !== null || confirming !== undefined;
  const [threads, setThreads] = useState<Thread[]>([]);

  /**
   * Notes ticked moments ago, still shown in the list. `leaving`: playing the
   * slide-out. Ids leave this map once the note is in the archive.
   */
  const [lingering, setLingering] = useState<ReadonlyMap<string, "staying" | "leaving">>(
    () => new Map(),
  );
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => clearTimeout(t));
  }, []);
  const setLinger = useCallback((id: string, state: "staying" | "leaving" | null) => {
    setLingering((prev) => {
      const next = new Map(prev);
      if (state === null) next.delete(id);
      else next.set(id, state);
      return next;
    });
  }, []);
  const stopLinger = useCallback(
    (id: string) => {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      setLinger(id, null);
    },
    [setLinger],
  );

  const reload = useCallback(
    () =>
      loadNotes().then(
        (loaded) => {
          const previous = notesRef.current;
          setNotes(loaded);
          setError(null);
          // Follow changes to the open note (enrichment, other windows) unless the user is editing it.
          const entry = draftRef.current;
          if (!entry) return;
          const fresh = loaded.find((n) => n.id === entry.id);
          const old = previous?.find((n) => n.id === entry.id);
          if (!fresh) setDraft(null);
          else if (!old || !isDirty(old, entry.values, tz))
            setDraft({ id: fresh.id, values: draftFromNote(fresh, tz) });
        },
        (err: unknown) => {
          setError(`Couldn't load notes: ${message(err)}`);
        },
      ),
    [loadNotes, setNotes, setDraft, tz],
  );

  const reloadThreads = useCallback(
    () =>
      loadThreads?.().then(setThreads, (err: unknown) => {
        setError(`Couldn't load threads: ${message(err)}`);
      }) ?? Promise.resolve(),
    [loadThreads],
  );

  useEffect(() => {
    void reload();
    void reloadThreads();
    return onNotesChanged(() => {
      void reload();
      void reloadThreads();
    });
  }, [reload, reloadThreads, onNotesChanged]);

  /** Writes `details` to `note` (shown at once), with undo. Returns the note as saved. */
  const saveDetails = useCallback(
    (note: Note, details: NoteDetails): Note => {
      const saved = applyDetails(note, details);
      setNotes(notesRef.current?.map((n) => (n.id === note.id ? saved : n)) ?? null);
      const back = inverseDetails(note, details);
      void setDetails(note.id, details)
        .then(
          () =>
            pushUndo({
              label: `${describeDetails(details)} “${noteLabel(note)}”`,
              undo: async () => {
                await setDetails(note.id, back);
                await reload();
              },
            }),
          (err: unknown) => {
            setError(`Couldn't save note: ${message(err)}`);
          },
        )
        .then(reload);
      return saved;
    },
    [setNotes, setDetails, reload, pushUndo],
  );

  /** Snoozes `note` (its reminder comes back later), or wakes it. */
  const snooze = useCallback(
    (note: Note, option: SnoozeOption | null) => {
      const until = option === null ? null : snoozeUntil(option, new Date(), tz).toISOString();
      saveDetails(note, { snoozed_until: until });
    },
    [saveDetails, tz],
  );

  /** Writes the changed fields of `entry`. Returns the note as saved, or null if nothing changed. */
  const commit = useCallback(
    (entry: Draft): Note | null => {
      const note = notesRef.current?.find((n) => n.id === entry.id);
      if (!note) return null;
      // A blank title keeps the one the note had.
      const values =
        entry.values.title.trim() === ""
          ? { ...entry.values, title: noteLabel(note) }
          : entry.values;
      let details: NoteDetails;
      try {
        details = detailsToSave(note, withDayForTime(values, new Date(), tz), tz);
      } catch (err) {
        setError(`Couldn't save note: ${message(err)}`);
        return null;
      }
      if (Object.keys(details).length === 0) return null;
      return saveDetails(note, details);
    },
    [tz, saveDetails],
  );

  /** Selects a note (opening its editor), or none. Saves edits to the note being left. */
  const select = useCallback(
    (id: string | null) => {
      const entry = draftRef.current;
      if (entry?.id === id) return;
      if (entry) commit(entry);
      setEditingTitle(null);
      const note = id === null ? undefined : notesRef.current?.find((n) => n.id === id);
      setDraft(note ? { id: note.id, values: draftFromNote(note, tz) } : null);
    },
    [commit, setDraft, tz],
  );

  /** Edits the title in place, with the caret at `caret` (where it was clicked) or the end. */
  const editTitle = useCallback(
    (note: Note, caret: number | null = null) => {
      select(note.id);
      setEditingTitle({ id: note.id, caret });
    },
    [select],
  );

  const saveDraft = useCallback(() => {
    const entry = draftRef.current;
    if (!entry) return;
    const saved = commit(entry);
    const note = saved ?? notesRef.current?.find((n) => n.id === entry.id);
    if (note) setDraft({ id: note.id, values: draftFromNote(note, tz) });
  }, [commit, setDraft, tz]);

  /** Ends in-place title editing, saving the new title or putting the old one back. */
  const finishTitle = useCallback(
    (save: boolean) => {
      setEditingTitle(null);
      const entry = draftRef.current;
      if (save || !entry) {
        saveDraft();
        return;
      }
      const note = notesRef.current?.find((n) => n.id === entry.id);
      if (note) setDraft({ id: entry.id, values: { ...entry.values, title: noteLabel(note) } });
    },
    [saveDraft, setDraft],
  );

  const revertDraft = useCallback(() => {
    const entry = draftRef.current;
    const note = entry && notesRef.current?.find((n) => n.id === entry.id);
    if (note) setDraft({ id: note.id, values: draftFromNote(note, tz) });
  }, [setDraft, tz]);

  const visible = useMemo(
    () =>
      (notes ?? []).filter(
        (n) => (n.status === "open" || lingering.has(n.id)) && !deleting.has(n.id),
      ),
    [notes, lingering, deleting],
  );
  /** Notes there are, not counting those being deleted. */
  const remaining = (notes ?? []).filter((n) => !deleting.has(n.id)).length;
  const archived = useMemo(
    () => archivedNotes((notes ?? []).filter((n) => !lingering.has(n.id) && !deleting.has(n.id))),
    [notes, lingering, deleting],
  );
  /** Threads with something written in them, by note id. */
  const withContent = useMemo(() => threadsByNote(threads), [threads]);
  const threadById = useMemo(() => new Map(threads.map((t) => [t.note_id, t])), [threads]);
  const threadText = useMemo(
    () => new Map([...withContent].map(([id, t]) => [id, plainText(t.body)])),
    [withContent],
  );
  const parents = useMemo(() => linkParents(threads), [threads]);
  const shown = useMemo(
    () => filterNotes(visible, { query, filter }, new Date(), tz, (id) => threadText.get(id) ?? ""),
    [visible, query, filter, tz, threadText],
  );
  const counts = useMemo(() => filterCounts(visible, new Date(), tz), [visible, tz]);
  const searching = query.trim() !== "" || filter !== null;
  const groups = useMemo(() => groupNotes(shown), [shown]);
  const snoozeLabel = (note: Note) => {
    const now = new Date();
    const until = snoozedUntil(note, now);
    return until ? formatSnooze(until, now, tz) : null;
  };
  const order = useMemo(() => groups.flatMap((g) => g.notes), [groups]);
  const selectedIndex = order.findIndex((n) => n.id === selectedId);
  const selected = order[selectedIndex];

  const toggle = useCallback(
    async (note: Note) => {
      // Toggling leaves the selection alone: a click on the box doesn't open the note.
      const next: NoteStatus = note.status === "open" ? "done" : "open";
      const done_at = next === "done" ? new Date().toISOString() : null;
      setNotes(
        notesRef.current?.map((n) => (n.id === note.id ? { ...n, status: next, done_at } : n)) ??
          null,
      );
      stopLinger(note.id);
      if (next === "done") {
        // Stay a moment, then slide out into the archive.
        setLinger(note.id, "staying");
        timers.current.set(
          note.id,
          setTimeout(() => {
            if (draftRef.current?.id === note.id) select(null);
            setLinger(note.id, "leaving");
            timers.current.set(
              note.id,
              setTimeout(() => stopLinger(note.id), prefersReducedMotion() ? 0 : LEAVE_MS),
            );
          }, ARCHIVE_DELAY_MS),
        );
      }
      try {
        const nextId = await setStatus(note.id, next);
        if (next === "done") {
          pushUndo(
            {
              label: `Done: “${noteLabel(note)}”`,
              undo: async () => {
                stopLinger(note.id);
                if (typeof nextId === "string" && undoRepeat) await undoRepeat(note.id, nextId);
                else await setStatus(note.id, "open");
                await reload();
              },
            },
            // No toast for a tick: the note stays ticked in the list for a moment, so
            // a click on the box takes it back. ⌘Z still works.
            { quiet: true },
          );
        }
      } catch (err) {
        setError(`Couldn't update note: ${message(err)}`);
      }
      await reload();
    },
    [setNotes, setStatus, undoRepeat, reload, setLinger, stopLinger, select, pushUndo],
  );

  const restore = useCallback(
    async (note: Note) => {
      setNotes(
        notesRef.current?.map((n) =>
          n.id === note.id ? { ...n, status: "open" as const, done_at: null } : n,
        ) ?? null,
      );
      try {
        await setStatus(note.id, "open");
        pushUndo({
          label: `Restored “${noteLabel(note)}”`,
          undo: async () => {
            await setStatus(note.id, "done", note.done_at ?? undefined);
            await reload();
          },
        });
      } catch (err) {
        setError(`Couldn't restore note: ${message(err)}`);
      }
      await reload();
    },
    [setNotes, setStatus, reload, pushUndo],
  );

  const markDeleting = useCallback((id: string, on: boolean) => {
    setDeleting((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  /**
   * Hides a note at once and deletes it for good when the undo
   * window ends (or when this window closes). Undo keeps it.
   */
  const remove = useCallback(
    (note: Note) => {
      if (deletes.current.has(note.id)) return;
      if (draftRef.current?.id === note.id) {
        // Close its details without saving: a save would put its own undo on top of this one.
        setEditingTitle(null);
        setDraft(null);
      }
      markDeleting(note.id, true);
      const entry: UndoEntry = {
        label: `Deleted “${noteLabel(note)}”`,
        undo: () => {
          const pending = deletes.current.get(note.id);
          if (pending) {
            clearTimeout(pending.timer);
            deletes.current.delete(note.id);
            markDeleting(note.id, false);
          }
          return Promise.resolve();
        },
      };
      const run = () => {
        deletes.current.delete(note.id);
        forgetUndo(entry);
        void deleteNote(note.id)
          .catch((err: unknown) => {
            setError(`Couldn't delete note: ${message(err)}`);
          })
          .then(reload)
          .then(() => markDeleting(note.id, false));
      };
      deletes.current.set(note.id, { timer: setTimeout(run, UNDO_TOAST_MS), run });
      pushUndo(entry);
    },
    [deleteNote, reload, markDeleting, pushUndo, forgetUndo, setDraft],
  );

  /** The trash icon on an open note: asks first, unless the user turned that off. */
  const requestDelete = useCallback(
    (note: Note) => {
      if (confirmDelete) setConfirmingId(note.id);
      else remove(note);
    },
    [confirmDelete, remove],
  );
  const cancelDelete = useCallback(() => setConfirmingId(null), []);
  function confirmedDelete(note: Note, dontAskAgain: boolean) {
    setConfirmingId(null);
    remove(note);
    if (!dontAskAgain) return;
    stopConfirmingDelete?.().catch((err: unknown) => {
      setError(`Couldn't save “Don't remind me again”: ${message(err)}`);
    });
  }

  // Deletes still waiting when the window goes away happen now.
  useEffect(() => {
    const pending = deletes.current;
    return () => {
      pending.forEach(({ timer, run }) => {
        clearTimeout(timer);
        run();
      });
    };
  }, []);

  const showSettings = useCallback(() => {
    setConfirmingId(null);
    select(null);
    setSettingsOpen(true);
  }, [select]);
  const hideSettings = useCallback(() => setSettingsOpen(false), []);
  const showArchive = useCallback(() => {
    select(null);
    setSettingsOpen(false);
    setArchiveOpen(true);
  }, [select]);
  const hideArchive = useCallback(() => setArchiveOpen(false), []);

  const openThread = useCallback(
    (note: Note, focusNotes = false) => {
      if (!loadThreads) return;
      select(null);
      setSettingsOpen(false);
      setArchiveOpen(false);
      setThreadOpen({ id: note.id, focusNotes });
      setThreadShown({ id: note.id, focusNotes });
      if (focusNotes && markPrompted) {
        void markPrompted(note.id).then(reloadThreads, (err: unknown) => {
          setError(`Couldn't save: ${message(err)}`);
        });
      }
    },
    [loadThreads, select, markPrompted, reloadThreads],
  );
  const hideThread = useCallback(() => {
    setThreadOpen(null);
    // The page saved on close; show its indicator and preview.
    setTimeout(() => void reloadThreads(), 50);
  }, [reloadThreads]);
  const dismissPrompt = useCallback(
    (note: Note) => {
      if (!markPrompted) return;
      void markPrompted(note.id).then(reloadThreads, (err: unknown) => {
        setError(`Couldn't save: ${message(err)}`);
      });
    },
    [markPrompted, reloadThreads],
  );
  const statusOf = useCallback(
    (id: string) => notesRef.current?.find((n) => n.id === id)?.status ?? null,
    [],
  );
  const createReminder = useCallback(
    async (text: string) => {
      if (!createNote) throw new Error("Reminders can't be made here.");
      const note = await createNote(text);
      await reload();
      return note.id;
    },
    [createNote, reload],
  );
  const threadPageError = useCallback((text: string) => setError(text), []);

  useEffect(() => {
    if (!onOpenNoteRequested) return;
    return onOpenNoteRequested((id) => {
      setConfirmingId(null);
      setSettingsOpen(false);
      setArchiveOpen(false);
      setThreadOpen(null);
      if (id === DIGEST_ID) {
        // The daily digest: show what's due today.
        select(null);
        setQuery("");
        setFilter("today");
        void reload();
        return;
      }
      void reload().then(() => {
        if (notesRef.current?.some((n) => n.id === id && n.status === "open")) select(id);
      });
    });
  }, [onOpenNoteRequested, reload, select]);

  useEffect(() => {
    if (!renderSettings || !onSettingsRequested) return;
    return onSettingsRequested(showSettings);
  }, [renderSettings, onSettingsRequested, showSettings]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      if (confirming) {
        // Only the prompt's own controls work until it is answered.
        if (event.key === "Escape") {
          event.preventDefault();
          cancelDelete();
        }
        return;
      }
      if (renderSettings && event.key === "," && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        showSettings();
        return;
      }
      if (event.key === "f" && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        if (settingsOpen || threadOpen) return;
        const field = archiveOpen ? archiveSearchRef.current : searchRef.current;
        field?.focus();
        field?.select();
        return;
      }
      if (
        event.key.toLowerCase() === "z" &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        !isField(event.target) &&
        !settingsOpen
      ) {
        event.preventDefault();
        void undoLast();
        return;
      }
      if (layerOpen) {
        if (event.key === "Escape" && !modified) {
          event.preventDefault();
          if (threadOpen) hideThread();
          else if (settingsOpen) hideSettings();
          else hideArchive();
        }
        return;
      }
      // Fields in the editor keep their keys; a focused button keeps Space and Enter.
      if (isField(event.target) || modified) return;
      if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === "n" && newNoteRef.current) {
        event.preventDefault();
        select(null);
        newNoteRef.current.focus();
        return;
      }
      if (order.length === 0) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("button") &&
        (event.key === " " || event.key === "Enter")
      )
        return;
      const move = (delta: number) => {
        const from = selectedIndex < 0 ? (delta > 0 ? -1 : order.length) : selectedIndex;
        const index = Math.min(order.length - 1, Math.max(0, from + delta));
        select(order[index]?.id ?? null);
      };
      switch (event.key) {
        case "ArrowDown":
        case "j":
          move(1);
          break;
        case "ArrowUp":
        case "k":
          move(-1);
          break;
        case "Home":
          move(-order.length);
          break;
        case "End":
          move(order.length);
          break;
        case " ":
        case "x":
          if (!selected) return;
          void toggle(selected);
          break;
        case "Enter":
        case "e": {
          const target = selected ?? order[0];
          if (!target) return;
          editTitle(target);
          break;
        }
        case "Escape":
          if (!selected) return;
          select(null);
          break;
        case "t":
          if (!selected || !loadThreads) return;
          openThread(selected);
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    order,
    selectedIndex,
    selected,
    select,
    toggle,
    editTitle,
    renderSettings,
    settingsOpen,
    archiveOpen,
    layerOpen,
    confirming,
    cancelDelete,
    showSettings,
    hideSettings,
    hideArchive,
    undoLast,
    threadOpen,
    hideThread,
    openThread,
    loadThreads,
  ]);

  // A search or filter that hides the selected note closes its details.
  useEffect(() => {
    if (selectedId && !order.some((n) => n.id === selectedId)) select(null);
  }, [order, selectedId, select]);

  useEffect(() => {
    if (selectedId)
      document.getElementById(`note-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const newNoteRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const archiveSearchRef = useRef<HTMLInputElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (settingsOpen) settingsRef.current?.focus();
  }, [settingsOpen]);
  const archiveRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (archiveOpen) archiveRef.current?.focus();
  }, [archiveOpen]);

  /** The thread's indicator: open checkboxes, or null when it has no thread. */
  function threadSummary(thread: Thread | undefined): RowThread | null {
    return thread ? checkCounts(thread.body) : null;
  }
  /** The reminder whose thread made this one (a checkbox), to jump back to it. */
  function parentOf(id: string): { label: string; open: () => void } | null {
    const parentId = parents.get(id);
    const parent = parentId ? notes?.find((n) => n.id === parentId) : undefined;
    if (!parent) return null;
    return { label: noteLabel(parent), open: () => openThread(parent) };
  }

  function onBackgroundClick(event: ReactMouseEvent) {
    if (event.target === event.currentTarget) select(null);
  }

  return (
    <>
      <main className="notes" inert={layerOpen} onClick={onBackgroundClick}>
        <div className="notes-toolbar">
          <button
            type="button"
            className="notes-tool"
            aria-label="Archive"
            title="Archive"
            onClick={showArchive}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <rect x="2" y="3" width="12" height="3.2" rx="1" />
              <path d="M3.2 6.2v6.3a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V6.2M6.5 9h3" />
            </svg>
          </button>
          {renderSettings && (
            <button
              type="button"
              className="notes-tool"
              aria-label="Settings"
              title="Settings"
              onClick={showSettings}
            >
              ⚙
            </button>
          )}
          {cropOut && (
            <button
              type="button"
              className="notes-tool"
              aria-label="Crop out"
              title="Crop out: a small window that stays on top"
              onClick={() => {
                select(null);
                cropOut();
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <rect x="1.75" y="3" width="12.5" height="10" rx="2" />
                <rect className="is-filled" x="8.25" y="5" width="4.25" height="3.25" rx="0.8" />
              </svg>
            </button>
          )}
        </div>
        {error && (
          <p className="notes-error" role="alert">
            {error}
          </p>
        )}
        {visible.length > 0 && (
          <SearchBar
            ref={searchRef}
            query={query}
            filter={filter}
            counts={counts}
            onQuery={setQuery}
            onFilter={setFilter}
            onEnterList={() => select(order[0]?.id ?? null)}
          />
        )}
        {searching && visible.length > 0 && shown.length === 0 && (
          <p className="notes-empty">
            No notes match.{" "}
            <button
              type="button"
              className="notes-link"
              onClick={() => {
                setQuery("");
                setFilter(null);
              }}
            >
              Show all
            </button>
          </p>
        )}
        {notes !== null && remaining > 0 && visible.length === 0 && (
          <p className="notes-empty">All done. Ticked notes are in the Archive.</p>
        )}
        {notes !== null && remaining === 0 && (
          <p className="notes-empty">
            {shortcut ? (
              <>
                No notes yet. Press <kbd>{shortcut}</kbd> anywhere to capture one.
              </>
            ) : (
              <>No notes yet. Pick a capture shortcut in Settings to start.</>
            )}
          </p>
        )}
        {groups.map((group) => (
          <section key={group.key} className="notes-group" aria-labelledby={`group-${group.key}`}>
            <h2 id={`group-${group.key}`}>
              {group.label} <span className="notes-count">{group.notes.length}</span>
            </h2>
            <ul role="listbox" aria-labelledby={`group-${group.key}`}>
              {group.notes.map((note) => (
                <NoteRow
                  key={note.id}
                  note={note}
                  leaving={lingering.get(note.id) === "leaving"}
                  due={dueLabel(note, new Date(), tz)}
                  selected={note.id === selectedId}
                  draft={draft?.id === note.id ? draft.values : null}
                  tz={tz}
                  editingTitle={
                    editingTitle?.id === note.id && draft?.id === note.id
                      ? { caret: editingTitle.caret }
                      : null
                  }
                  snoozedLabel={snoozeLabel(note)}
                  onSnooze={(option) => snooze(note, option)}
                  {...(loadThreads
                    ? {
                        thread: threadSummary(withContent.get(note.id)),
                        onOpenThread: () => openThread(note),
                        prompt: shouldPromptNotes(note, threadById.get(note.id), new Date()),
                        onPrompt: () => openThread(note, true),
                        onDismissPrompt: () => dismissPrompt(note),
                        snippet: threadSnippet(note, query, threadText.get(note.id) ?? ""),
                        parent: parentOf(note.id),
                      }
                    : {})}
                  onSelect={() => select(note.id)}
                  onEditTitle={(caret) => editTitle(note, caret)}
                  onFinishTitle={finishTitle}
                  onToggle={() => void toggle(note)}
                  onDelete={() => requestDelete(note)}
                  onChange={(values) => setDraft({ id: note.id, values })}
                  onSave={saveDraft}
                  onRevert={revertDraft}
                />
              ))}
            </ul>
          </section>
        ))}
        <div className="notes-dock">
          {addNote && <NewNote ref={newNoteRef} save={addNote} />}
          {order.length > 0 && (
            <footer className="notes-help">
              <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>space</kbd> done / reopen · <kbd>enter</kbd>{" "}
              edit · <kbd>esc</kbd> close
              {loadThreads && (
                <>
                  {" "}
                  · <kbd>t</kbd> thread
                </>
              )}
              {addNote && (
                <>
                  {" "}
                  · <kbd>n</kbd> new note
                </>
              )}
              {shortcut && (
                <>
                  {" "}
                  · <kbd>{shortcut}</kbd> capture
                </>
              )}
            </footer>
          )}
        </div>
      </main>
      {renderSettings && settings.mounted && (
        <div
          ref={settingsRef}
          className={`settings-layer${settings.leaving ? " is-leaving" : ""}`}
          role="dialog"
          aria-label="Settings"
          tabIndex={-1}
          inert={settings.leaving}
        >
          <header className="settings-layer-header">
            <h1>Settings</h1>
            <button type="button" onClick={hideSettings}>
              Done
            </button>
          </header>
          {renderSettings()}
        </div>
      )}
      {archive.mounted && (
        <div
          ref={archiveRef}
          className={`settings-layer${archive.leaving ? " is-leaving" : ""}`}
          role="dialog"
          aria-label="Archive"
          tabIndex={-1}
          inert={archive.leaving}
        >
          <header className="settings-layer-header">
            <h1>Archive</h1>
            <button type="button" onClick={hideArchive}>
              Done
            </button>
          </header>
          <ArchiveView
            searchRef={archiveSearchRef}
            notes={archived}
            now={new Date()}
            onRestore={(note) => void restore(note)}
            onDelete={remove}
          />
        </div>
      )}
      {threadShown && threadPresence.mounted && (
        <ThreadLayer
          key={threadShown.id}
          note={(notes ?? []).find((n) => n.id === threadShown.id)}
          thread={threadById.get(threadShown.id)}
          focusNotes={threadShown.focusNotes}
          leaving={threadPresence.leaving}
          due={(() => {
            const note = (notes ?? []).find((n) => n.id === threadShown.id);
            return note ? (dueLabel(note, new Date(), tz)?.text ?? null) : null;
          })()}
          save={(body) => saveThread?.(threadShown.id, body) ?? Promise.resolve()}
          statusOf={statusOf}
          onToggleLinked={(id, done) => {
            const linked = notesRef.current?.find((n) => n.id === id);
            if (linked && (linked.status === "done") !== done) void toggle(linked);
          }}
          {...(createNote ? { createReminder } : {})}
          onError={threadPageError}
          onClose={hideThread}
          tz={tz}
        />
      )}
      {confirming && (
        <DeleteConfirm
          key={confirming.id}
          label={noteLabel(confirming)}
          hasThread={withContent.has(confirming.id)}
          repeats={confirming.recurrence !== null}
          onCancel={cancelDelete}
          onDelete={(dontAskAgain) => confirmedDelete(confirming, dontAskAgain)}
        />
      )}
      {history.toast && !settingsOpen && (
        <UndoToast
          key={history.toast.label}
          label={history.toast.label}
          onUndo={() => void undoLast()}
        />
      )}
    </>
  );
}

interface NoteRowProps {
  note: Note;
  /** Sliding out of the list into the archive. */
  leaving: boolean;
  due: ReturnType<typeof dueLabel>;
  selected: boolean;
  /** The editor's values while this note is selected. */
  draft: DetailsDraft | null;
  tz: string;
  /** The title shows as a text field, in place. */
  editingTitle: { caret: number | null } | null;
  onSelect: () => void;
  /** `caret`: the character offset that was clicked, or null for the end. */
  onEditTitle: (caret: number | null) => void;
  /** Enter or blur saves (true); Escape puts the old title back (false). */
  onFinishTitle: (save: boolean) => void;
  onToggle: () => void;
  /** The trash icon (open notes only). */
  onDelete: () => void;
  onChange: (values: DetailsDraft) => void;
  onSave: () => void;
  onRevert: () => void;
  /** "3:40 PM" while snoozed, else null. */
  snoozedLabel: string | null;
  onSnooze: (option: SnoozeOption | null) => void;
  /** Threads are on: the thread's checkbox counts, or null when the note has none. */
  thread?: RowThread | null;
  onOpenThread?: () => void;
  /** Show "Add notes?" (a meeting that just happened). */
  prompt?: boolean;
  onPrompt?: () => void;
  onDismissPrompt?: () => void;
  /** The thread line a search matched, when the title didn't. */
  snippet?: string | null;
  /** The reminder whose thread this one came from. */
  parent?: { label: string; open: () => void } | null;
}

/** What a row shows about its thread: open and total checkboxes. */
export interface RowThread {
  open: number;
  total: number;
}

/** A small button on a row that doesn't take focus from the list or select the row. */
function RowButton({
  className,
  label,
  title,
  onClick,
  children,
}: {
  className: string;
  label: string;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      title={title ?? label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

function NoteRow({
  note,
  leaving,
  due,
  selected,
  draft,
  tz,
  editingTitle,
  onSelect,
  onEditTitle,
  onFinishTitle,
  onToggle,
  onDelete,
  onChange,
  onSave,
  onRevert,
  snoozedLabel,
  onSnooze,
  thread,
  onOpenThread,
  prompt,
  onPrompt,
  onDismissPrompt,
  snippet,
  parent,
}: NoteRowProps) {
  const panel = usePresence(selected);
  const done = note.status === "done";
  const values = draft ?? draftFromNote(note, tz);
  // Enter, Escape and blur can all end one edit; only the first counts.
  const finished = useRef(false);
  function finish(save: boolean) {
    if (finished.current) return;
    finished.current = true;
    onFinishTitle(save);
  }
  function onTitleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      finish(event.key === "Enter");
    }
  }
  return (
    <li
      id={`note-${note.id}`}
      role="option"
      aria-selected={selected}
      className={`note${done ? " note-done" : ""}${leaving ? " note-leaving" : ""}`}
      onClick={onSelect}
    >
      <div className="note-row">
        <DoneControl done={done} onToggle={onToggle} onFocus={onSelect} />
        {editingTitle ? (
          <input
            className="note-text note-edit"
            aria-label="Title"
            value={values.title}
            autoFocus
            spellCheck={false}
            onFocus={(e) => {
              finished.current = false;
              const end = e.currentTarget.value.length;
              const at = Math.min(editingTitle.caret ?? end, end);
              e.currentTarget.setSelectionRange(at, at);
            }}
            onChange={(e) => onChange({ ...values, title: e.target.value })}
            onKeyDown={onTitleKeyDown}
            onBlur={() => finish(true)}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span
            className="note-text"
            title={note.raw_text}
            onClick={(e) => {
              e.stopPropagation();
              onEditTitle(clickedOffset(e.currentTarget));
            }}
          >
            {noteLabel(note)}
          </span>
        )}
        {isUnsorted(note) && note.enrichment_status === "failed" && (
          <span className="note-tag">couldn&apos;t sort</span>
        )}
        <UrgencyMark urgency={note.urgency} />
        {note.recurrence && (
          <svg
            className="note-repeat"
            viewBox="0 0 16 16"
            role="img"
            aria-label={`Repeats: ${RECURRENCE_LABELS[note.recurrence].toLowerCase()}`}
          >
            <title>{RECURRENCE_LABELS[note.recurrence]}</title>
            <path d="M3 7.5a5 5 0 0 1 8.6-3.4L13 5.5M13 2.5v3h-3M13 8.5a5 5 0 0 1-8.6 3.4L3 10.5M3 13.5v-3h3" />
          </svg>
        )}
        {parent && (
          <RowButton
            className="note-parent"
            label={`From the thread of ${parent.label}`}
            onClick={parent.open}
          >
            ↳ {parent.label}
          </RowButton>
        )}
        {prompt && onPrompt && (
          <span className="note-prompt">
            <RowButton className="note-prompt-open" label="Add notes" onClick={onPrompt}>
              Add notes?
            </RowButton>
            {onDismissPrompt && (
              <RowButton className="note-prompt-dismiss" label="Not now" onClick={onDismissPrompt}>
                ×
              </RowButton>
            )}
          </span>
        )}
        {snoozedLabel && <span className="note-due note-snoozed">Snoozed · {snoozedLabel}</span>}
        {due && (
          <span className={`note-due${due.state && !snoozedLabel ? ` is-${due.state}` : ""}`}>
            {due.text}
          </span>
        )}
        {!done && (
          <span className="note-actions">
            <RowButton className="note-action note-delete" label="Delete note" onClick={onDelete}>
              <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <path d="M3 4.5h10M6.5 4.5v-1a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1M4.3 4.5l.6 8a1 1 0 0 0 1 1h4.2a1 1 0 0 0 1-1l.6-8M6.8 7v4M9.2 7v4" />
              </svg>
            </RowButton>
            {!snoozedLabel && (
              <RowButton
                className="note-action"
                label="Snooze for an hour"
                onClick={() => onSnooze("1h")}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M8 3.5a4.5 4.5 0 1 0 4.5 4.5M9.5 2.5h3l-3 3.5h3" />
                </svg>
              </RowButton>
            )}
            {onOpenThread && !thread && (
              <RowButton className="note-action" label="Start a thread" onClick={onOpenThread}>
                <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M8 3.5v9M3.5 8h9" />
                </svg>
              </RowButton>
            )}
          </span>
        )}
        {/* Last, where "+" was: snooze → thread whether or not one exists yet. */}
        {thread && onOpenThread && (
          <RowButton
            className="note-thread"
            label={thread.open > 0 ? `Open thread (${thread.open} to do)` : "Open thread"}
            onClick={onOpenThread}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M3 4.5h10M3 8h10M3 11.5h6" />
            </svg>
            {thread.open > 0 && <span>{thread.open}</span>}
          </RowButton>
        )}
      </div>
      {snippet && <p className="note-snippet">{snippet}</p>}
      {panel.mounted && (
        <NotePanel
          noteId={note.id}
          draft={values}
          today={dayInZone(new Date(), tz)}
          leaving={panel.leaving}
          onChange={onChange}
          onSave={onSave}
          onRevert={onRevert}
          snoozedLabel={snoozedLabel}
          {...(done ? {} : { onSnooze })}
        />
      )}
    </li>
  );
}

/** The character offset in `element`'s text where the user just clicked, or null. */
function clickedOffset(element: HTMLElement): number | null {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.anchorNode) return null;
  return element.contains(selection.anchorNode) ? selection.anchorOffset : null;
}
