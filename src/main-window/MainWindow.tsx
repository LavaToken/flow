import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { Note, NoteStatus } from "../domain/note";
import { DEFAULT_HOTKEY, formatHotkey } from "../settings/hotkey";
import { formatDue, groupNotes, isUnsorted, noteLabel } from "./groups";
import "./main-window.css";

export interface MainWindowProps {
  loadNotes: () => Promise<Note[]>;
  setStatus: (id: string, status: NoteStatus) => Promise<void>;
  /** Saves a new title. The raw text the user captured is never changed. */
  setTitle: (id: string, title: string) => Promise<void>;
  /** Subscribes to "notes may have changed"; returns an unsubscribe function. */
  onNotesChanged: (callback: () => void) => () => void;
  /** IANA zone for due dates. Defaults to the system zone. */
  timeZone?: string;
  /** The capture hotkey in use (accelerator), or null if none is registered. */
  hotkey?: string | null;
  /** Opens the settings window (gear button, Cmd/Ctrl+,). */
  openSettings?: () => void;
}

/**
 * All notes grouped by domain. Keyboard: ↑/↓ or j/k to move, Space or x to mark
 * done/reopen, Enter or e (or a click on the text) to edit the title (Enter saves,
 * Escape cancels).
 */
export function MainWindow({
  loadNotes,
  setStatus,
  setTitle,
  onNotesChanged,
  timeZone,
  hotkey = DEFAULT_HOTKEY,
  openSettings,
}: MainWindowProps) {
  const shortcut = hotkey === null ? null : formatHotkey(hotkey);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditingState] = useState<{ id: string; text: string } | null>(null);
  // Mirrors `editing` so Enter, Escape and blur never act on a stale or finished edit.
  const editingRef = useRef<{ id: string; text: string } | null>(null);
  const setEditing = useCallback((next: { id: string; text: string } | null) => {
    editingRef.current = next;
    setEditingState(next);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const tz = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const reload = useCallback(
    () =>
      loadNotes().then(
        (loaded) => {
          setNotes(loaded);
          setError(null);
        },
        (err: unknown) => {
          setError(`Couldn't load notes: ${err instanceof Error ? err.message : String(err)}`);
        },
      ),
    [loadNotes],
  );

  useEffect(() => {
    void reload();
    return onNotesChanged(() => void reload());
  }, [reload, onNotesChanged]);

  const groups = useMemo(() => groupNotes(notes ?? []), [notes]);
  const order = useMemo(() => groups.flatMap((g) => g.notes), [groups]);
  const selectedIndex = Math.max(
    0,
    order.findIndex((n) => n.id === selectedId),
  );
  const selected = order[selectedIndex];

  const toggle = useCallback(
    async (note: Note) => {
      const next: NoteStatus = note.status === "open" ? "done" : "open";
      setSelectedId(note.id);
      setNotes(
        (current) => current?.map((n) => (n.id === note.id ? { ...n, status: next } : n)) ?? null,
      );
      try {
        await setStatus(note.id, next);
      } catch (err) {
        setError(`Couldn't update note: ${err instanceof Error ? err.message : String(err)}`);
      }
      await reload();
    },
    [setStatus, reload],
  );

  const startEditing = useCallback(
    (note: Note) => {
      setSelectedId(note.id);
      setEditing({ id: note.id, text: noteLabel(note) });
    },
    [setEditing],
  );

  const saveEdit = useCallback(async () => {
    const edit = editingRef.current;
    if (!edit) return;
    setEditing(null);
    const note = notes?.find((n) => n.id === edit.id);
    const text = edit.text.trim();
    if (!note || text.length === 0 || text === noteLabel(note)) return;
    setNotes(
      (current) => current?.map((n) => (n.id === note.id ? { ...n, title: text } : n)) ?? null,
    );
    try {
      await setTitle(note.id, text);
    } catch (err) {
      setError(`Couldn't save title: ${err instanceof Error ? err.message : String(err)}`);
    }
    await reload();
  }, [notes, setTitle, reload, setEditing]);

  function onEditKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void saveEdit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setEditing(null);
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (openSettings && event.key === "," && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        openSettings();
        return;
      }
      if (editing || event.metaKey || event.ctrlKey || event.altKey || order.length === 0) return;
      const move = (delta: number) => {
        const index = Math.min(order.length - 1, Math.max(0, selectedIndex + delta));
        setSelectedId(order[index]?.id ?? null);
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
          if (selected) void toggle(selected);
          break;
        case "Enter":
        case "e":
          if (selected) startEditing(selected);
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editing, order, selectedIndex, selected, toggle, startEditing, openSettings]);

  useEffect(() => {
    if (selected)
      document.getElementById(`note-${selected.id}`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <main className="notes">
      {openSettings && (
        <button
          type="button"
          className="notes-settings"
          aria-label="Settings"
          title="Settings"
          onClick={openSettings}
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
            {group.notes.map((note) => {
              const due = formatDue(note, tz);
              const isSelected = note.id === selected?.id;
              return (
                <li
                  key={note.id}
                  id={`note-${note.id}`}
                  role="option"
                  aria-selected={isSelected}
                  className={`note${note.status === "done" ? " note-done" : ""}`}
                  onClick={() => setSelectedId(note.id)}
                >
                  <input
                    type="checkbox"
                    tabIndex={-1}
                    aria-label={note.status === "done" ? "Reopen" : "Mark done"}
                    checked={note.status === "done"}
                    onChange={() => void toggle(note)}
                    onClick={(e) => e.stopPropagation()}
                  />
                  {editing?.id === note.id ? (
                    <input
                      className="note-edit"
                      aria-label="Edit title"
                      value={editing.text}
                      autoFocus
                      spellCheck={false}
                      onChange={(e) => setEditing({ id: note.id, text: e.target.value })}
                      onKeyDown={onEditKeyDown}
                      onBlur={() => void saveEdit()}
                    />
                  ) : (
                    <span
                      className="note-text"
                      title={note.raw_text}
                      onClick={(e) => {
                        e.stopPropagation();
                        startEditing(note);
                      }}
                    >
                      {noteLabel(note)}
                    </span>
                  )}
                  {isUnsorted(note) && note.enrichment_status === "failed" && (
                    <span className="note-tag">couldn&apos;t sort</span>
                  )}
                  {due && <span className="note-due">{due}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {order.length > 0 && (
        <footer className="notes-help">
          <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>space</kbd> done / reopen · <kbd>enter</kbd> edit
          {shortcut && (
            <>
              {" "}
              · <kbd>{shortcut}</kbd> capture
            </>
          )}
        </footer>
      )}
    </main>
  );
}
