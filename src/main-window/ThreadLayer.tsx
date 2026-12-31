import { useEffect, useRef } from "react";
import type { Note } from "../domain/note";
import type { Thread } from "../domain/thread";
import { hasContent } from "../threads/blocks";
import { ThreadView, type ThreadViewProps } from "../threads/ThreadView";
import { noteLabel } from "./groups";

export interface ThreadLayerProps extends Omit<ThreadViewProps, "note"> {
  /** The reminder; undefined once it is gone (the page closes). */
  note: Note | undefined;
  thread: Thread | undefined;
  /** The reminder's due label ("Today · 3:00 PM"), or null. */
  due: string | null;
  leaving: boolean;
  onClose: () => void;
}

/**
 * A reminder's thread, shown over the list like settings: the reminder as the
 * title, Done (or Escape) to go back. Saving happens in ThreadView.
 */
export function ThreadLayer({ note, due, leaving, onClose, ...view }: ThreadLayerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const gone = note === undefined;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!note) return null;
  return (
    <div
      ref={ref}
      className={`settings-layer thread-layer${leaving ? " is-leaving" : ""}`}
      role="dialog"
      aria-label={`Notes page: ${noteLabel(note)}`}
      tabIndex={-1}
      inert={leaving}
    >
      <header className="settings-layer-header thread-header">
        <div className="thread-heading">
          <h1>{noteLabel(note)}</h1>
          {due && <p className="thread-due">{due}</p>}
        </div>
        <button type="button" onClick={onClose}>
          Done
        </button>
      </header>
      <div className="thread-page">
        <ThreadView note={note} {...view} />
        {!hasContent(view.thread?.body) && (
          <p className="thread-tip">
            You can also add a line from the capture bar: type{" "}
            <q>for {noteLabel(note).split(/\s+/).slice(0, 3).join(" ")}: ask about…</q>
          </p>
        )}
      </div>
    </div>
  );
}
