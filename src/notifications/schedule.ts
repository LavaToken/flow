import type { Note } from "../domain/note";
import { snoozedUntil } from "../domain/snooze";
import { nextDigest, type DigestSettings } from "./digest";

/** One notification to show at `at_ms`. Mirrors `Reminder` in notifications.rs. */
export interface Reminder {
  /** The note's id: one reminder per note. */
  id: string;
  /** Milliseconds since the Unix epoch. */
  at_ms: number;
  title: string;
  body: string;
  /** `reminder` banners offer snooze buttons; `digest` has none. */
  kind: "reminder" | "digest";
}

/**
 * Reminders for open, enriched notes with a due instant still in the future,
 * fired at that stored instant: a fuzzy date ("due fri") fires at its saved
 * default hour. A snoozed note fires when its snooze ends instead (due date or
 * not). Times that already passed get none (no burst of stale reminders on
 * startup).
 */
export function remindersFor(notes: Note[], now: Date, tz: string, locale?: string): Reminder[] {
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
  });
  const day = new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return notes.flatMap((note): Reminder[] => {
    if (note.status !== "open") return [];
    const title = note.title ?? note.raw_text;
    const due = note.due === null || note.due_confidence === "none" ? null : new Date(note.due);
    const dueText =
      due === null || Number.isNaN(due.getTime())
        ? null
        : note.due_confidence === "exact"
          ? time.format(due)
          : day.format(due);
    const snooze = snoozedUntil(note, now);
    if (snooze) {
      const body = dueText ? `Snoozed · due ${dueText}` : "Snoozed reminder";
      return [{ id: note.id, at_ms: snooze.getTime(), title, body, kind: "reminder" }];
    }
    if (note.enrichment_status !== "done" || note.due === null || note.due_confidence === "none") {
      return [];
    }
    const at = new Date(note.due);
    if (Number.isNaN(at.getTime()) || at <= now) return [];
    return [{ id: note.id, at_ms: at.getTime(), title, body: `Due ${dueText}`, kind: "reminder" }];
  });
}

export interface SyncRemindersDeps {
  listNotes: () => Promise<Note[]>;
  /** Replaces the whole native schedule (see notifications.rs). */
  setSchedule: (reminders: Reminder[]) => Promise<void>;
  /** The daily digest settings; without it there is no digest. */
  digest?: () => Promise<DigestSettings>;
  now?: () => Date;
  timeZone?: () => string;
  log?: (message: string) => void;
}

/**
 * Recomputes every reminder (and the next daily digest) from the database and
 * hands the full list to the native scheduler, which adds, moves and cancels as needed. Call it on startup
 * and after any note changes. Never throws.
 */
export function createSyncReminders(deps: SyncRemindersDeps): () => Promise<void> {
  const now = deps.now ?? (() => new Date());
  const timeZone = deps.timeZone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const log = deps.log ?? ((m: string) => console.warn(`flow notifications: ${m}`));
  let running: Promise<void> = Promise.resolve();

  async function sync() {
    try {
      const notes = await deps.listNotes();
      const at = now();
      const tz = timeZone();
      const reminders = remindersFor(notes, at, tz);
      const settings = await deps.digest?.().catch((err: unknown) => {
        log(`could not read digest settings: ${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      });
      const digest = settings ? nextDigest(notes, settings, at, tz) : null;
      await deps.setSchedule(digest ? [...reminders, digest] : reminders);
    } catch (err) {
      log(`could not update reminders: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Run one sync at a time, in call order, so an older list never wins.
  return () => {
    running = running.then(sync);
    return running;
  };
}
