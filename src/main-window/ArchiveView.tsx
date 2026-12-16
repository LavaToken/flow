import { useMemo, useState, type RefObject } from "react";
import type { Note } from "../domain/note";
import { ARCHIVE_DAYS } from "../domain/note";
import { daysLeftLabel } from "./archive";
import { matchesQuery } from "./filters";
import { noteLabel } from "./groups";

export interface ArchiveViewProps {
  /** Archived (done) notes, in the order to show them. */
  notes: Note[];
  now: Date;
  onRestore: (note: Note) => void;
  onDelete: (note: Note) => void;
  /** The search field, for ⌘F. */
  searchRef?: RefObject<HTMLInputElement | null>;
}

/**
 * Done notes, with a search field. Each can go back to the list or be deleted
 * for good (undo brings it back for a few seconds). Notes left here are deleted
 * ARCHIVE_DAYS after they were ticked.
 */
export function ArchiveView({ notes, now, onRestore, onDelete, searchRef }: ArchiveViewProps) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => notes.filter((n) => matchesQuery(n, query)), [notes, query]);
  return (
    <div className="archive">
      <p className="archive-intro">
        Done notes move here and are deleted {ARCHIVE_DAYS} days after you tick them.
      </p>
      {notes.length > 0 && (
        <label className="notes-search-field archive-search">
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.4 10.4 13.5 13.5" />
          </svg>
          <input
            ref={searchRef}
            type="search"
            aria-label="Search the archive"
            placeholder="Search"
            value={query}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query !== "") {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
          />
        </label>
      )}
      {notes.length === 0 ? (
        <p className="archive-empty">Nothing archived.</p>
      ) : shown.length === 0 ? (
        <p className="archive-empty">No archived notes match.</p>
      ) : (
        <ul className="archive-list">
          {shown.map((note) => (
            <li key={note.id} className="archive-item">
              <div className="archive-text">
                <span className="archive-title" title={note.raw_text}>
                  {noteLabel(note)}
                </span>
                <span className="archive-meta">{daysLeftLabel(note, now)}</span>
              </div>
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
                  onClick={() => onDelete(note)}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
