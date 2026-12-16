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
import type { Note, NoteStatus } from "../domain/note";
import { DEFAULT_HOTKEY, formatHotkey } from "../settings/hotkey";
import { applyDetails, detailsToSave, draftFromNote, isDirty, type DetailsDraft } from "./details";
import { ARCHIVE_DELAY_MS, archivedNotes } from "./archive";
import { ArchiveView } from "./ArchiveView";
import { formatDue, groupNotes, isUnsorted, noteLabel } from "./groups";
import { LEAVE_MS, prefersReducedMotion, usePresence } from "./motion";
import { NewNote } from "./NewNote";
import { DoneControl } from "./DoneControl";
import { NotePanel } from "./NotePanel";
import { UrgencyMark } from "./UrgencyMark";
import "./main-window.css";

export interface MainWindowProps {
  loadNotes: () => Promise<Note[]>;
  /** Marking a note done archives it (after ARCHIVE_DELAY_MS in the list). */
  setStatus: (id: string, status: NoteStatus) => Promise<void>;
  /** Permanently deletes an archived note. */
  deleteNote: (id: string) => Promise<void>;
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
  deleteNote,
  addNote,
  setDetails,
  onNotesChanged,
  timeZone,
  hotkey = DEFAULT_HOTKEY,
  renderSettings,
  onSettingsRequested,
  cropOut,
  onOpenNoteRequested,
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settings = usePresence(settingsOpen);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archive = usePresence(archiveOpen);
  const layerOpen = settingsOpen || archiveOpen;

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

  useEffect(() => {
    void reload();
    return onNotesChanged(() => void reload());
  }, [reload, onNotesChanged]);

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
        details = detailsToSave(note, values, tz);
      } catch (err) {
        setError(`Couldn't save note: ${message(err)}`);
        return null;
      }
      if (Object.keys(details).length === 0) return null;
      const saved = applyDetails(note, details);
      setNotes(notesRef.current?.map((n) => (n.id === note.id ? saved : n)) ?? null);
      void setDetails(note.id, details)
        .catch((err: unknown) => {
          setError(`Couldn't save note: ${message(err)}`);
        })
        .then(reload);
      return saved;
    },
    [tz, setNotes, setDetails, reload],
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
    () => (notes ?? []).filter((n) => n.status === "open" || lingering.has(n.id)),
    [notes, lingering],
  );
  const archived = useMemo(
    () => archivedNotes((notes ?? []).filter((n) => !lingering.has(n.id))),
    [notes, lingering],
  );
  const groups = useMemo(() => groupNotes(visible), [visible]);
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
        await setStatus(note.id, next);
      } catch (err) {
        setError(`Couldn't update note: ${message(err)}`);
      }
      await reload();
    },
    [setNotes, setStatus, reload, setLinger, stopLinger, select],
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
      } catch (err) {
        setError(`Couldn't restore note: ${message(err)}`);
      }
      await reload();
    },
    [setNotes, setStatus, reload],
  );

  const remove = useCallback(
    async (note: Note) => {
      setNotes(notesRef.current?.filter((n) => n.id !== note.id) ?? null);
      try {
        await deleteNote(note.id);
      } catch (err) {
        setError(`Couldn't delete note: ${message(err)}`);
      }
      await reload();
    },
    [setNotes, deleteNote, reload],
  );

  const showSettings = useCallback(() => {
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

  useEffect(() => {
    if (!onOpenNoteRequested) return;
    return onOpenNoteRequested((id) => {
      setSettingsOpen(false);
      setArchiveOpen(false);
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
      if (renderSettings && event.key === "," && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        showSettings();
        return;
      }
      if (layerOpen) {
        if (event.key === "Escape" && !modified) {
          event.preventDefault();
          if (settingsOpen) hideSettings();
          else hideArchive();
        }
        return;
      }
      // Fields in the editor keep their keys; a focused button keeps Space and Enter.
      if (isField(event.target) || modified) return;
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
    layerOpen,
    showSettings,
    hideSettings,
    hideArchive,
  ]);

  useEffect(() => {
    if (selectedId)
      document.getElementById(`note-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const newNoteRef = useRef<HTMLInputElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (settingsOpen) settingsRef.current?.focus();
  }, [settingsOpen]);
  const archiveRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (archiveOpen) archiveRef.current?.focus();
  }, [archiveOpen]);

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
        {notes !== null && notes.length > 0 && visible.length === 0 && (
          <p className="notes-empty">All done. Ticked notes are in the Archive.</p>
        )}
        {notes !== null && notes.length === 0 && (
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
                  due={formatDue(note, tz)}
                  selected={note.id === selectedId}
                  draft={draft?.id === note.id ? draft.values : null}
                  tz={tz}
                  editingTitle={
                    editingTitle?.id === note.id && draft?.id === note.id
                      ? { caret: editingTitle.caret }
                      : null
                  }
                  onSelect={() => select(note.id)}
                  onEditTitle={(caret) => editTitle(note, caret)}
                  onFinishTitle={finishTitle}
                  onToggle={() => void toggle(note)}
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
            notes={archived}
            now={new Date()}
            onRestore={(note) => void restore(note)}
            onDelete={(note) => void remove(note)}
          />
        </div>
      )}
    </>
  );
}

interface NoteRowProps {
  note: Note;
  /** Sliding out of the list into the archive. */
  leaving: boolean;
  due: string | null;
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
  onChange: (values: DetailsDraft) => void;
  onSave: () => void;
  onRevert: () => void;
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
  onChange,
  onSave,
  onRevert,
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
        {due && <span className="note-due">{due}</span>}
      </div>
      {panel.mounted && (
        <NotePanel
          noteId={note.id}
          draft={values}
          leaving={panel.leaving}
          onChange={onChange}
          onSave={onSave}
          onRevert={onRevert}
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
