import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Note, NoteStatus } from "../domain/note";
import type { Thread } from "../domain/thread";
import { checkCounts, threadsByNote } from "../threads/summary";
import { ThreadReader } from "../threads/ThreadReader";
import "../threads/threads.css";
import { nextDueChange, rankNotes } from "../domain/relevance";
import { formatSnooze, snoozedUntil, snoozeUntil } from "../domain/snooze";
import { DoneControl } from "../main-window/DoneControl";
import { dueLabel, noteLabel } from "../main-window/groups";
import { LEAVE_MS, prefersReducedMotion } from "../main-window/motion";
import { UrgencyMark } from "../main-window/UrgencyMark";
import "../main-window/main-window.css";
import "./mini.css";

/** How many notes the crop-out window shows. */
export const MINI_LIMIT = 5;
/** How long a ticked note stays (ticked) before it slides out (ms). */
export const MINI_TICK_MS = 600;
/** Longest timer the browser keeps (about 24.8 days). */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export interface MiniWindowProps {
  loadNotes: () => Promise<Note[]>;
  setStatus: (id: string, status: NoteStatus) => Promise<unknown>;
  /** Subscribes to "notes may have changed"; returns an unsubscribe function. */
  onNotesChanged: (callback: () => void) => () => void;
  /** Subscribes to "the window was just shown"; returns an unsubscribe function. */
  onShown: (callback: () => void) => () => void;
  /** Back to the full window. */
  expand: () => void;
  /** Snoozes a note until `until` (ISO). Without it there is no snooze button. */
  snooze?: (id: string, until: string) => Promise<unknown>;
  /** Sizes the window to its content height (points). */
  fitHeight?: (height: number) => void;
  timeZone?: string;
  /** Injected for tests. */
  now?: () => Date;
  /** Every thread. Without it, notes show no thread button. */
  loadThreads?: () => Promise<Thread[]>;
  /** Saves a thread after a checkbox was ticked here. */
  saveThread?: (noteId: string, body: string, base: string) => Promise<string>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The crop-out window: the few most relevant open notes (deadline and
 * urgency, see domain/relevance.ts), with a done box each and a button back to
 * the full window. Re-ranks when notes change, when shown, and when the next
 * due time passes; it never polls.
 */
export function MiniWindow({
  loadNotes,
  setStatus,
  onNotesChanged,
  onShown,
  expand,
  snooze,
  fitHeight,
  timeZone,
  now: clock = () => new Date(),
  loadThreads,
  saveThread,
}: MiniWindowProps) {
  const tz = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clockRef = useRef(clock);
  useEffect(() => {
    clockRef.current = clock;
  });
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [now, setNow] = useState(() => clock());
  const [error, setError] = useState<string | null>(null);
  /** Notes ticked here, still shown: `ticked` first, then `leaving` (sliding out). */
  const [ticked, setTicked] = useState<ReadonlyMap<string, "ticked" | "leaving">>(() => new Map());
  /** Bumped each time the window is shown, to replay the entrance. */
  const [shownCount, setShownCount] = useState(0);

  const [threads, setThreads] = useState<Thread[]>([]);
  /** The note whose thread is shown instead of the list, if any. */
  const [threadId, setThreadId] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      Promise.all([loadNotes(), loadThreads?.() ?? Promise.resolve(null)]).then(
        ([loaded, loadedThreads]) => {
          setNotes(loaded);
          if (loadedThreads) setThreads(loadedThreads);
          setNow(clockRef.current());
          setError(null);
        },
        (err: unknown) => setError(`Couldn't load notes: ${message(err)}`),
      ),
    [loadNotes, loadThreads],
  );
  const withContent = useMemo(() => threadsByNote(threads), [threads]);

  useEffect(() => {
    void reload();
    return onNotesChanged(() => void reload());
  }, [reload, onNotesChanged]);

  useEffect(
    () =>
      onShown(() => {
        setShownCount((n) => n + 1);
        void reload();
      }),
    [onShown, reload],
  );

  // Redraw when the next deadline passes, so it moves up as overdue.
  useEffect(() => {
    if (!notes) return;
    const next = nextDueChange(notes, now);
    if (!next) return;
    const wait = Math.min(next.getTime() - now.getTime() + 50, MAX_TIMEOUT_MS);
    const timer = setTimeout(() => setNow(clockRef.current()), wait);
    return () => clearTimeout(timer);
  }, [notes, now]);

  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => clearTimeout(t));
  }, []);
  const later = useCallback((ms: number, f: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      f();
    }, ms);
    timers.current.add(timer);
  }, []);

  const shown = useMemo(() => {
    // A ticked note keeps its place until it has slid out.
    const pool = (notes ?? []).map((n) =>
      ticked.has(n.id) ? { ...n, status: "open" as const } : n,
    );
    return rankNotes(pool, now, MINI_LIMIT);
  }, [notes, ticked, now]);

  const tick = useCallback(
    (note: Note) => {
      if (ticked.has(note.id)) return;
      setTicked((prev) => new Map(prev).set(note.id, "ticked"));
      const reduced = prefersReducedMotion();
      later(reduced ? 0 : MINI_TICK_MS, () => {
        setTicked((prev) => new Map(prev).set(note.id, "leaving"));
        later(reduced ? 0 : LEAVE_MS, () => {
          setTicked((prev) => {
            const next = new Map(prev);
            next.delete(note.id);
            return next;
          });
        });
      });
      setStatus(note.id, "done").then(reload, (err: unknown) => {
        setError(`Couldn't update note: ${message(err)}`);
        setTicked((prev) => {
          const next = new Map(prev);
          next.delete(note.id);
          return next;
        });
      });
    },
    [ticked, later, setStatus, reload],
  );

  const snoozeHour = useCallback(
    (note: Note) => {
      if (!snooze) return;
      const until = snoozeUntil("1h", clockRef.current(), tz).toISOString();
      snooze(note.id, until).then(reload, (err: unknown) => {
        setError(`Couldn't snooze note: ${message(err)}`);
      });
    },
    [snooze, tz, reload],
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const fittedRef = useRef(0);
  useLayoutEffect(() => {
    const height = rootRef.current?.offsetHeight ?? 0;
    if (height > 0 && height !== fittedRef.current) {
      fittedRef.current = height;
      fitHeight?.(height);
    }
  });

  const openNote = threadId ? notes?.find((n) => n.id === threadId) : undefined;
  const openThread = threadId ? withContent.get(threadId) : undefined;
  const statusOf = (id: string) => notes?.find((n) => n.id === id)?.status ?? null;
  const saveBody = (noteId: string, body: string, base: string) => {
    setThreads((prev) => prev.map((t) => (t.note_id === noteId ? { ...t, body } : t)));
    // Lines added elsewhere meanwhile come back with the reload.
    saveThread?.(noteId, body, base).then(reload, (err: unknown) => {
      setError(`Couldn't save the thread: ${message(err)}`);
    });
  };
  const toggleLinked = (id: string, done: boolean) => {
    setStatus(id, done ? "done" : "open").then(reload, (err: unknown) => {
      setError(`Couldn't update note: ${message(err)}`);
    });
  };

  if (threadId && openNote && openThread) {
    return (
      <div ref={rootRef} className="mini">
        <header className="mini-header" data-tauri-drag-region>
          <button
            type="button"
            className="mini-expand mini-back"
            aria-label="Back"
            title="Back to the list"
            onClick={() => setThreadId(null)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M10 3.5 5.5 8l4.5 4.5" />
            </svg>
          </button>
          <h1 className="mini-thread-title" data-tauri-drag-region title={noteLabel(openNote)}>
            {noteLabel(openNote)}
          </h1>
          <button
            type="button"
            className="mini-expand"
            aria-label="Expand"
            title="Back to the full window"
            onClick={expand}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
            </svg>
          </button>
        </header>
        {error && (
          <p className="mini-error" role="alert">
            {error}
          </p>
        )}
        <ThreadReader
          key={threadId}
          body={openThread.body}
          statusOf={statusOf}
          save={(body, base) => saveBody(threadId, body, base)}
          onToggleLinked={toggleLinked}
          onBack={() => setThreadId(null)}
        />
      </div>
    );
  }

  return (
    <div ref={rootRef} className="mini">
      <header className="mini-header" data-tauri-drag-region>
        <h1 data-tauri-drag-region>Up next</h1>
        <button
          type="button"
          className="mini-expand"
          aria-label="Expand"
          title="Back to the full window"
          onClick={expand}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
          </svg>
        </button>
      </header>
      {error && (
        <p className="mini-error" role="alert">
          {error}
        </p>
      )}
      {notes !== null && shown.length === 0 && !error && <p className="mini-empty">All clear.</p>}
      {shown.length > 0 && (
        <ul key={shownCount} className="mini-list" aria-label="Most relevant notes">
          {shown.map((note) => {
            const state = ticked.get(note.id);
            const due = dueLabel(note, now, tz);
            const until = snoozedUntil(note, now);
            const snoozed = until && `Snoozed · ${formatSnooze(until, now, tz)}`;
            const when = [snoozed, due?.text].filter(Boolean).join(" · ");
            return (
              <li
                key={note.id}
                className={`mini-note${state ? " is-done" : ""}${state === "leaving" ? " is-leaving" : ""}`}
              >
                <DoneControl
                  done={state !== undefined}
                  onToggle={() => tick(note)}
                  onFocus={() => {}}
                />
                <div className="mini-text">
                  <span className="mini-title" title={note.raw_text}>
                    {noteLabel(note)}
                  </span>
                  {(when || note.urgency !== null) && (
                    <span className={`mini-meta${due?.state && !until ? ` is-${due.state}` : ""}`}>
                      <UrgencyMark urgency={note.urgency} />
                      {when && <span>{when}</span>}
                    </span>
                  )}
                </div>
                {snooze && !state && !until && (
                  <button
                    type="button"
                    className="mini-snooze"
                    aria-label={`Snooze ${noteLabel(note)} for an hour`}
                    title="Snooze for an hour"
                    onClick={() => snoozeHour(note)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                      <path d="M8 3.5a4.5 4.5 0 1 0 4.5 4.5M9.5 2.5h3l-3 3.5h3" />
                    </svg>
                  </button>
                )}
                {withContent.has(note.id) && !state && (
                  <button
                    type="button"
                    className="mini-thread-open"
                    aria-label={`Open the notes page of ${noteLabel(note)}`}
                    title="Open notes page"
                    onClick={() => setThreadId(note.id)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                      <path d="M3 4.5h10M3 8h10M3 11.5h6" />
                    </svg>
                    {(() => {
                      const open = checkCounts(withContent.get(note.id)?.body ?? "").open;
                      return open > 0 ? <span>{open}</span> : null;
                    })()}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
