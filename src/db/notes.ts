import type { Note } from "../domain/note";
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

export interface NotesRepository {
  /** Saves raw text immediately with enrichment_status = 'pending'. */
  create(rawText: string, options?: CreateNoteOptions): Promise<Note>;
  get(id: string): Promise<Note | null>;
  /** Newest first. */
  list(): Promise<Note[]>;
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
  };
}
