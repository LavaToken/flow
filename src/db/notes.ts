import {
  ARCHIVE_DAYS,
  DOMAINS,
  RECURRENCES,
  URGENCIES,
  type Domain,
  type Note,
  type NoteStatus,
  type Recurrence,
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
  /** null clears it, so the note shows what was typed (used by undo). */
  title?: string | null;
  /** null moves the note back to "Unsorted". */
  domain?: Domain | null;
  /** null clears the due date (`due_confidence = 'none'`). */
  due?: DueEdit | null;
  /** null clears it. */
  urgency?: Urgency | null;
  /** null makes it a one-off note. */
  recurrence?: Recurrence | null;
  /** ISO 8601 instant, or null to wake it. A new due date wakes it unless this is given. */
  snoozed_until?: string | null;
}

/** The next note of a repeating series, made when the current one is ticked. */
export interface NextOccurrence {
  /** Injected for tests; defaults to a random UUID. */
  id?: string;
  /** ISO 8601 instant. */
  due: string;
  due_confidence: "exact" | "fuzzy";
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
  /**
   * Ticks a repeating open note: archives it (its rule moves on) and adds the next
   * one, a copy with the same text, title, domain, urgency and rule, due at
   * `next` (see nextOccurrence in src/domain/recurrence.ts). Returns the new note, or null (and changes nothing) when the
   * note isn't open or doesn't repeat.
   */
  completeRecurring(id: string, next: NextOccurrence, now?: Date): Promise<Note | null>;
  /**
   * Takes back `completeRecurring`: deletes the copy `nextId` if it is still open
   * and reopens `id` with the rule again. Nothing the user typed is lost: the
   * copy's raw text is the original's.
   */
  undoRecurring(id: string, nextId: string): Promise<void>;
  /**
   * Adds notes from an export or backup, keeping every field. A note whose id is
   * already here is skipped, never overwritten. Returns how many were added.
   */
  importNotes(notes: readonly Note[]): Promise<number>;
  /** Permanently deletes an archived (done) note and its thread. Open notes are never deleted. */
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
   * enrichment keeps a title, domain, due date or rule set here (and never touches
   * urgency). A new due date wakes a snoozed note. Throws EmptyNoteError for a blank
   * title and RangeError for an unknown domain, urgency or rule, or an invalid instant.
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

/** Deletes threads whose note is gone (threads go with their note). */
async function dropOrphanThreads(db: SqlDriver): Promise<void> {
  await db.execute("DELETE FROM threads WHERE note_id NOT IN (SELECT id FROM notes)");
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
        recurrence: null,
        snoozed_until: null,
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
             recurrence = COALESCE(recurrence, ?),
             due_confidence = CASE WHEN due IS NULL THEN ? ELSE due_confidence END,
             due = COALESCE(due, ?),
             enrichment_status = 'done'
         WHERE id = ? AND enrichment_status != 'done'`,
        [parsed.title, parsed.domain, parsed.recurrence, parsed.due_confidence, parsed.due, id],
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
        const text = details.title === null ? null : details.title.trim();
        if (text === "") throw new EmptyNoteError();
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
      if (details.recurrence !== undefined) {
        if (details.recurrence !== null && !RECURRENCES.includes(details.recurrence)) {
          throw new RangeError(`Unknown repeat: ${details.recurrence}`);
        }
        sets.push("recurrence = ?");
        params.push(details.recurrence);
      }
      if (details.snoozed_until !== undefined) {
        const until = details.snoozed_until;
        if (until !== null && Number.isNaN(Date.parse(until))) {
          throw new RangeError(`Invalid snooze time: ${until}`);
        }
        sets.push("snoozed_until = ?");
        params.push(until === null ? null : new Date(until).toISOString());
      } else if (details.due !== undefined) {
        sets.push("snoozed_until = NULL");
      }
      if (sets.length === 0) return;
      await db.execute(`UPDATE notes SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
    },

    async setStatus(id, status, now = new Date()) {
      await db.execute(
        `UPDATE notes
         SET done_at = CASE WHEN ? = 'done' THEN COALESCE(CASE WHEN status = 'done' THEN done_at END, ?) END,
             snoozed_until = CASE WHEN status = ? THEN snoozed_until END,
             status = ?
         WHERE id = ?`,
        [status, now.toISOString(), status, status, id],
      );
    },

    async completeRecurring(id, next, now = new Date()) {
      const current = await db.select<Note>(
        "SELECT * FROM notes WHERE id = ? AND status = 'open' AND recurrence IS NOT NULL",
        [id],
      );
      if (current.length === 0) return null;
      const nextId = next.id ?? crypto.randomUUID();
      if (Number.isNaN(Date.parse(next.due))) {
        throw new RangeError(`Invalid due date: ${next.due}`);
      }
      const due = new Date(next.due).toISOString();
      // The copy first: if the second statement fails, nothing is lost.
      await db.execute(
        `INSERT INTO notes
           (id, raw_text, title, domain, due, due_confidence, status, enrichment_status,
            created_at, urgency, recurrence)
         SELECT ?, raw_text, title, domain, ?, ?, 'open', enrichment_status, ?, urgency, recurrence
         FROM notes WHERE id = ?`,
        [nextId, due, next.due_confidence, now.toISOString(), id],
      );
      await db.execute(
        `UPDATE notes
         SET status = 'done', done_at = ?, recurrence = NULL, snoozed_until = NULL
         WHERE id = ?`,
        [now.toISOString(), id],
      );
      const rows = await db.select<Note>("SELECT * FROM notes WHERE id = ?", [nextId]);
      return rows[0] ?? null;
    },

    async undoRecurring(id, nextId) {
      await db.execute(
        `UPDATE notes
         SET status = 'open', done_at = NULL,
             recurrence = COALESCE((SELECT recurrence FROM notes WHERE id = ?), recurrence)
         WHERE id = ?`,
        [nextId, id],
      );
      await db.execute("DELETE FROM notes WHERE id = ? AND status = 'open'", [nextId]);
      await dropOrphanThreads(db);
    },

    async importNotes(incoming) {
      let added = 0;
      for (const n of incoming) {
        const before = await db.select<{ n: number }>(
          "SELECT COUNT(*) AS n FROM notes WHERE id = ?",
          [n.id],
        );
        if ((before[0]?.n ?? 0) > 0) continue;
        await db.execute(
          `INSERT INTO notes
             (id, raw_text, title, domain, due, due_confidence, status, enrichment_status,
              created_at, done_at, urgency, recurrence, snoozed_until)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            n.id,
            n.raw_text,
            n.title,
            n.domain,
            n.due,
            n.due_confidence,
            n.status,
            n.enrichment_status,
            n.created_at,
            n.done_at,
            n.urgency,
            n.recurrence,
            n.snoozed_until,
          ],
        );
        added += 1;
      }
      return added;
    },

    async deleteArchived(id) {
      await db.execute("DELETE FROM notes WHERE id = ? AND status = 'done'", [id]);
      await dropOrphanThreads(db);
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
      await dropOrphanThreads(db);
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
