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
import { formatDue, groupNotes, isUnsorted, noteLabel } from "./groups";
import { usePresence } from "./motion";
import { NotePanel } from "./NotePanel";
import "./main-window.css";

export interface MainWindowProps {
  loadNotes: () => Promise<Note[]>;
  setStatus: (id: string, status: NoteStatus) => Promise<void>;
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
 * All notes grouped by domain. Keyboard: ↑/↓ or j/k to move, Space or x to mark
 * done/reopen, Enter or e (or a click on the text) to edit, Escape to close the
 * editor. Selecting a note opens its editor (title, due date and time, domain);
 * moving away saves it.
 */
export function MainWindow({
  loadNotes,
  setStatus,
  setDetails,
  onNotesChanged,
  timeZone,
  hotkey = DEFAULT_HOTKEY,
  renderSettings,
  onSettingsRequested,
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

  const groups = useMemo(() => groupNotes(notes ?? []), [notes]);
  const order = useMemo(() => groups.flatMap((g) => g.notes), [groups]);
  const selectedIndex = order.findIndex((n) => n.id === selectedId);
  const selected = order[selectedIndex];

  const toggle = useCallback(
    async (note: Note) => {
      // Toggling leaves the selection alone: a click on the box doesn't open the note.
      const next: NoteStatus = note.status === "open" ? "done" : "open";
      setNotes(
        notesRef.current?.map((n) => (n.id === note.id ? { ...n, status: next } : n)) ?? null,
      );
      try {
        await setStatus(note.id, next);
      } catch (err) {
        setError(`Couldn't update note: ${message(err)}`);
      }
      await reload();
    },
    [setNotes, setStatus, reload],
  );

  const showSettings = useCallback(() => {
    select(null);
    setSettingsOpen(true);
  }, [select]);
  const hideSettings = useCallback(() => setSettingsOpen(false), []);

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
      if (settingsOpen) {
        if (event.key === "Escape" && !modified) {
          event.preventDefault();
          hideSettings();
        }
        return;
      }
      // Fields in the editor keep their keys; a focused button keeps Space and Enter.
      if (isField(event.target) || modified || order.length === 0) return;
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
    showSettings,
    hideSettings,
  ]);

  useEffect(() => {
    if (selectedId)
      document.getElementById(`note-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const settingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (settingsOpen) settingsRef.current?.focus();
  }, [settingsOpen]);

  function onBackgroundClick(event: ReactMouseEvent) {
    if (event.target === event.currentTarget) select(null);
  }

  return (
    <>
      <main className="notes" inert={settingsOpen} onClick={onBackgroundClick}>
        {renderSettings && (
          <button
            type="button"
            className="notes-settings"
            aria-label="Settings"
            title="Settings"
            onClick={showSettings}
          >
            ⚙
          </button>
        )}
        {error && (
          <p className="notes-error" role="alert">
            {error}
          </p>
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
        {order.length > 0 && (
          <footer className="notes-help">
            <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>space</kbd> done / reopen · <kbd>enter</kbd> edit
            · <kbd>esc</kbd> close
            {shortcut && (
              <>
                {" "}
                · <kbd>{shortcut}</kbd> capture
              </>
            )}
          </footer>
        )}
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
    </>
  );
}

interface NoteRowProps {
  note: Note;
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
      className={`note${done ? " note-done" : ""}`}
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

/** A round done/reopen checkbox with an animated tick. */
function DoneControl({
  done,
  onToggle,
  onFocus,
}: {
  done: boolean;
  onToggle: () => void;
  onFocus: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? "Reopen" : "Mark done"}
      className="note-check"
      // A click shouldn't take focus from the list; Tab still reaches it.
      onMouseDown={(e) => e.preventDefault()}
      onFocus={onFocus}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M4.5 8.5 7 11l4.5-5.5" />
      </svg>
    </button>
  );
}

/** The character offset in `element`'s text where the user just clicked, or null. */
function clickedOffset(element: HTMLElement): number | null {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.anchorNode) return null;
  return element.contains(selection.anchorNode) ? selection.anchorOffset : null;
}
