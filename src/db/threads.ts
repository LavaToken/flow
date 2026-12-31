import type { Thread } from "../domain/thread";
import { mergeLines } from "../domain/mergeLines";
import type { SqlDriver } from "./driver";

/** Another window changing the thread between a read and a write is rare; twice in a row more so. */
const MAX_SAVE_ATTEMPTS = 8;

export interface ThreadsRepository {
  /** Every thread, any order. */
  list(): Promise<Thread[]>;
  get(noteId: string): Promise<Thread | null>;
  /**
   * Writes `body` as the thread of `noteId`, creating it if needed (one per
   * note). A blank body deletes the thread, unless it carries prompted_at
   * (then the row stays, empty, so the prompt isn't asked again).
   *
   * `options.base` is the body the edit started from. When the saved one has moved on since
   * (a line came in from the capture bar, a box was ticked in the crop-out window),
   * the two are merged line by line, so neither side's lines are lost. Resolves to
   * the body now saved. A `body` equal to its base writes nothing: it just reads.
   */
  save(noteId: string, body: string, options?: { base?: string; now?: Date }): Promise<string>;
  /** Marks the "Add notes?" prompt as done for `noteId` (creating an empty thread if needed). */
  markPrompted(noteId: string, now?: Date): Promise<void>;
  /**
   * Adds threads from an export or backup. Skips notes that already have one, and
   * threads whose note isn't here. Returns how many were added.
   */
  importThreads(threads: readonly Thread[]): Promise<number>;
}

export function createThreadsRepository(db: SqlDriver): ThreadsRepository {
  return {
    list() {
      return db.select<Thread>("SELECT * FROM threads ORDER BY updated_at DESC");
    },

    async get(noteId) {
      const rows = await db.select<Thread>("SELECT * FROM threads WHERE note_id = ?", [noteId]);
      return rows[0] ?? null;
    },

    async save(noteId, body, { base, now = new Date() } = {}) {
      const at = now.toISOString();
      const read = async () =>
        (await db.select<Thread>("SELECT * FROM threads WHERE note_id = ?", [noteId]))[0]?.body;
      let current = await read();
      if (body === base) return current ?? "";
      for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
        // An empty saved body is no thread: the page started from a template.
        const saved = current ?? "";
        const wanted =
          base === undefined || saved.trim() === "" ? body : mergeLines(base, body, saved);
        // Each write only lands if the body is still the one just read.
        if (wanted.trim() === "") {
          if (current === undefined) return "";
          await db.execute(
            "DELETE FROM threads WHERE note_id = ? AND body = ? AND prompted_at IS NULL",
            [noteId, saved],
          );
          await db.execute(
            "UPDATE threads SET body = '', updated_at = ? WHERE note_id = ? AND body = ?",
            [at, noteId, saved],
          );
        } else if (current === undefined) {
          await db.execute(
            `INSERT INTO threads (note_id, body, created_at, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (note_id) DO NOTHING`,
            [noteId, wanted, at, at],
          );
        } else if (wanted !== saved) {
          await db.execute(
            "UPDATE threads SET body = ?, updated_at = ? WHERE note_id = ? AND body = ?",
            [wanted, at, noteId, saved],
          );
        }
        current = await read();
        if ((current ?? "") === (wanted.trim() === "" ? "" : wanted)) return current ?? "";
      }
      throw new Error("the thread kept changing while it was being saved");
    },

    async markPrompted(noteId, now = new Date()) {
      const at = now.toISOString();
      await db.execute(
        `INSERT INTO threads (note_id, body, created_at, updated_at, prompted_at)
         VALUES (?, '', ?, ?, ?)
         ON CONFLICT (note_id) DO UPDATE SET prompted_at = COALESCE(prompted_at, excluded.prompted_at)`,
        [noteId, at, at, at],
      );
    },

    async importThreads(incoming) {
      let added = 0;
      for (const t of incoming) {
        const before = await db.select<{ n: number }>(
          `SELECT (SELECT COUNT(*) FROM threads WHERE note_id = ?) +
                  (SELECT COUNT(*) = 0 FROM notes WHERE id = ?) AS n`,
          [t.note_id, t.note_id],
        );
        if ((before[0]?.n ?? 0) > 0) continue;
        await db.execute(
          `INSERT INTO threads (note_id, body, created_at, updated_at, prompted_at)
           VALUES (?, ?, ?, ?, ?)`,
          [t.note_id, t.body, t.created_at, t.updated_at, t.prompted_at],
        );
        added += 1;
      }
      return added;
    },
  };
}
