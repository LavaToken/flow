import {
  ARCHIVE_DAYS,
  DOMAINS,
  URGENCIES,
  type Domain,
  type Note,
  type NoteStatus,
  type Urgency,
} from "../domain/note";
import type { ParsedNote } from "../domain/parser";
import type { SqlDriver } from "./driver";

export class EmptyNoteError extends Error {
  constructor() {
    super("Note text is empty");
    this.name = "EmptyNoteError";
  }
}

export interface CreateNoteOptions {
  /** Injected for tests; defaults to a random UUID. */
  id?: string;
  /** Injected for tests; defaults to the current time. */
  now?: Date;
}

/** A due date the user picked. `exact` when they gave a time, `fuzzy` for a day alone. */
export interface DueEdit {
  /** ISO 8601 instant. */
  due: string;
  due_confidence: "exact" | "fuzzy";
}

/** Derived fields the user edits in the main window. Fields left out are not touched. */
export interface NoteDetails {
  title?: string;
  /** null moves the note back to "Unsorted". */
  domain?: Domain | null;
  /** null clears the due date (`due_confidence = 'none'`). */
  due?: DueEdit | null;
  /** null clears it. */
  urgency?: Urgency | null;
}

export interface NotesRepository {
  /** Saves raw text immediately with enrichment_status = 'pending'. */
  create(rawText: string, options?: CreateNoteOptions): Promise<Note>;
  get(id: string): Promise<Note | null>;
  /** Newest first. */
  list(): Promise<Note[]>;
  /** Notes still waiting for enrichment (`pending` or `failed`), oldest first. */
  listUnenriched(): Promise<Note[]>;
  /**
   * Writes the parsed fields and sets enrichment_status = 'done'. Never touches
   * raw_text, and keeps a title the user already set. Does nothing if the note
   * is gone or already done.
   */
  completeEnrichment(id: string, parsed: ParsedNote): Promise<void>;
  /** Sets enrichment_status = 'failed' unless the note is already done. Never touches raw_text. */
  failEnrichment(id: string): Promise<void>;
  /**
   * Marks a note done (archiving it, `done_at = now`) or reopens it (`done_at = null`).
   * Touches only `status` and `done_at`; marking a done note done again keeps its `done_at`.
   */
  setStatus(id: string, status: NoteStatus, now?: Date): Promise<void>;
  /** Permanently deletes an archived (done) note. Open notes are never deleted. */
  deleteArchived(id: string): Promise<void>;
  /**
   * Permanently deletes archived notes marked done more than ARCHIVE_DAYS before `now`,
   * then compacts the database file. Returns how many were deleted.
   */
  purgeArchived(now?: Date): Promise<number>;
  /**
   * Sets the title the user typed (trimmed). Never touches raw_text. A later
   * enrichment keeps it. Throws EmptyNoteError for a blank title.
   */
  setTitle(id: string, title: string): Promise<void>;
  /**
   * Writes the given derived fields in one update. Never touches raw_text. A later
   * enrichment keeps a title, domain or due date set here (and never touches urgency).
   * Throws EmptyNoteError for a blank title and RangeError for an unknown domain or
   * urgency, or an invalid due instant.
   */
  setDetails(id: string, details: NoteDetails): Promise<void>;
}

/**
 * Shrinks the database file after deletes, so they free disk space. Best effort:
 * SQLite refuses while another connection is mid-transaction, and the next
 * delete tries again.
 */
async function compact(db: SqlDriver): Promise<void> {
  try {
    await db.execute("VACUUM");
  } catch (err) {
    console.warn("flow: could not compact the database", err);
  }
}

export function createNotesRepository(db: SqlDriver): NotesRepository {
  return {
    async create(rawText, options = {}) {
      const text = rawText.trim();
      if (text.length === 0) throw new EmptyNoteError();

      const note: Note = {
        id: options.id ?? crypto.randomUUID(),
        raw_text: text,
        title: null,
        domain: null,
        due: null,
        due_confidence: "none",
        status: "open",
        enrichment_status: "pending",
        created_at: (options.now ?? new Date()).toISOString(),
        done_at: null,
        urgency: null,
      };

      await db.execute(
        `INSERT INTO notes
           (id, raw_text, title, domain, due, due_confidence, status, enrichment_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          note.id,
          note.raw_text,
          note.title,
          note.domain,
          note.due,
          note.due_confidence,
          note.status,
          note.enrichment_status,
          note.created_at,
        ],
      );
      return note;
    },

    async get(id) {
      const rows = await db.select<Note>("SELECT * FROM notes WHERE id = ?", [id]);
      return rows[0] ?? null;
    },

    async list() {
      return db.select<Note>("SELECT * FROM notes ORDER BY created_at DESC, rowid DESC");
    },

    async listUnenriched() {
      return db.select<Note>(
        `SELECT * FROM notes
         WHERE enrichment_status IN ('pending', 'failed')
         ORDER BY created_at ASC, rowid ASC`,
      );
    },

    async completeEnrichment(id, parsed) {
      await db.execute(
        `UPDATE notes
         SET title = COALESCE(title, ?),
             domain = COALESCE(domain, ?),
             due_confidence = CASE WHEN due IS NULL THEN ? ELSE due_confidence END,
             due = COALESCE(due, ?),
             enrichment_status = 'done'
         WHERE id = ? AND enrichment_status != 'done'`,
        [parsed.title, parsed.domain, parsed.due_confidence, parsed.due, id],
      );
    },

    async setTitle(id, title) {
      const text = title.trim();
      if (text.length === 0) throw new EmptyNoteError();
      await db.execute("UPDATE notes SET title = ? WHERE id = ?", [text, id]);
    },

    async setDetails(id, details) {
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      if (details.title !== undefined) {
        const text = details.title.trim();
        if (text.length === 0) throw new EmptyNoteError();
        sets.push("title = ?");
        params.push(text);
      }
      if (details.domain !== undefined) {
        if (details.domain !== null && !DOMAINS.includes(details.domain)) {
          throw new RangeError(`Unknown domain: ${details.domain}`);
        }
        sets.push("domain = ?");
        params.push(details.domain);
      }
      if (details.due !== undefined) {
        const due = details.due;
        if (due !== null && Number.isNaN(Date.parse(due.due))) {
          throw new RangeError(`Invalid due date: ${due.due}`);
        }
        sets.push("due = ?", "due_confidence = ?");
        params.push(
          due === null ? null : new Date(due.due).toISOString(),
          due?.due_confidence ?? "none",
        );
      }
      if (details.urgency !== undefined) {
        if (details.urgency !== null && !URGENCIES.includes(details.urgency)) {
          throw new RangeError(`Unknown urgency: ${String(details.urgency)}`);
        }
        sets.push("urgency = ?");
        params.push(details.urgency);
      }
      if (sets.length === 0) return;
      await db.execute(`UPDATE notes SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
    },

    async setStatus(id, status, now = new Date()) {
      await db.execute(
        `UPDATE notes
         SET done_at = CASE WHEN ? = 'done' THEN COALESCE(CASE WHEN status = 'done' THEN done_at END, ?) END,
             status = ?
         WHERE id = ?`,
        [status, now.toISOString(), status, id],
      );
    },

    async deleteArchived(id) {
      await db.execute("DELETE FROM notes WHERE id = ? AND status = 'done'", [id]);
      await compact(db);
    },

    async purgeArchived(now = new Date()) {
      const cutoff = new Date(now.getTime() - ARCHIVE_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const old = await db.select<{ n: number }>(
        "SELECT COUNT(*) AS n FROM notes WHERE status = 'done' AND done_at < ?",
        [cutoff],
      );
      const count = old[0]?.n ?? 0;
      if (count === 0) return 0;
      await db.execute("DELETE FROM notes WHERE status = 'done' AND done_at < ?", [cutoff]);
      await compact(db);
      return count;
    },

    async failEnrichment(id) {
      await db.execute(
        `UPDATE notes SET enrichment_status = 'failed'
         WHERE id = ? AND enrichment_status != 'done'`,
        [id],
      );
    },
  };
}
