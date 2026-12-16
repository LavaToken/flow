import { useState } from "react";
import type { Note } from "../domain/note";
import { ARCHIVE_DAYS } from "../domain/note";
import { daysLeftLabel } from "./archive";
import { noteLabel } from "./groups";

export interface ArchiveViewProps {
  /** Archived (done) notes, in the order to show them. */
  notes: Note[];
  now: Date;
  onRestore: (note: Note) => void;
  onDelete: (note: Note) => void;
}

/**
 * Done notes. Each can go back to the list or be deleted for good; deleting asks
 * first. Notes left here are deleted ARCHIVE_DAYS after they were ticked.
 */
export function ArchiveView({ notes, now, onRestore, onDelete }: ArchiveViewProps) {
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <div className="archive">
      <p className="archive-intro">
        Done notes move here and are deleted {ARCHIVE_DAYS} days after you tick them.
      </p>
      {notes.length === 0 ? (
        <p className="archive-empty">Nothing archived.</p>
      ) : (
        <ul className="archive-list">
          {notes.map((note) => (
            <li key={note.id} className="archive-item">
              <div className="archive-text">
                <span className="archive-title" title={note.raw_text}>
                  {noteLabel(note)}
                </span>
                <span className="archive-meta">{daysLeftLabel(note, now)}</span>
              </div>
              {confirming === note.id ? (
                <div className="archive-actions" role="group" aria-label="Delete this note?">
                  <button type="button" onClick={() => setConfirming(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="archive-danger"
                    autoFocus
                    onClick={() => {
                      setConfirming(null);
                      onDelete(note);
                    }}
                  >
                    Delete forever
                  </button>
                </div>
              ) : (
                <div className="archive-actions">
                  <button
                    type="button"
                    aria-label={`Restore ${noteLabel(note)}`}
                    onClick={() => onRestore(note)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${noteLabel(note)}`}
                    onClick={() => setConfirming(note.id)}
                  >
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
