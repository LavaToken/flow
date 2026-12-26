import type { Thread } from "../domain/thread";
import type { SqlDriver } from "./driver";

export interface ThreadsRepository {
  /** Every thread, any order. */
  list(): Promise<Thread[]>;
  get(noteId: string): Promise<Thread | null>;
  /**
   * Writes `body` as the thread of `noteId`, creating it if needed (one per
   * note). A blank body deletes the thread, unless it carries prompted_at
   * (then the row stays, empty, so the prompt isn't asked again).
   */
  save(noteId: string, body: string, now?: Date): Promise<void>;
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

    async save(noteId, body, now = new Date()) {
      const at = now.toISOString();
      if (body.trim() === "") {
        await db.execute("DELETE FROM threads WHERE note_id = ? AND prompted_at IS NULL", [noteId]);
        await db.execute("UPDATE threads SET body = '', updated_at = ? WHERE note_id = ?", [
          at,
          noteId,
        ]);
        return;
      }
      await db.execute(
        `INSERT INTO threads (note_id, body, created_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (note_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
        [noteId, body, at, at],
      );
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
