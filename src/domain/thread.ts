/** Fields mirror the `threads` table one-to-one (see src-tauri/migrations/0006). */

/**
 * A thread: the notes page behind one reminder (meeting prep, questions, notes).
 * One per note at most; it goes when its note is deleted.
 */
export interface Thread {
  /** The note this thread belongs to (also the primary key). */
  note_id: string;
  /** Markdown: headings, bullets and checkboxes (see src/threads/blocks.ts). */
  body: string;
  /** ISO 8601 timestamp (UTC). */
  created_at: string;
  /** ISO 8601 timestamp (UTC). */
  updated_at: string;
  /** When the "Add notes?" prompt after the event was shown and acted on; null until then. */
  prompted_at: string | null;
}
