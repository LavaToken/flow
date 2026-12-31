import type { Note } from "../domain/note";
import { describeMinutes, nextReminder } from "../domain/reminder";
import type { Thread } from "../domain/thread";
import { zonedWallClock } from "../domain/time";
import { previewLines } from "../threads/summary";
import { DIGEST_ID, digestFor, nextDigest, type DigestSettings } from "./digest";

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

const sameDay = (a: Date, b: Date, tz: string) => {
  const [x, y] = [zonedWallClock(a, tz), zonedWallClock(b, tz)];
  return x.year === y.year && x.month === y.month && x.day === y.day;
};

/**
 * The reminder each open note still has to send (see nextReminder), sorted by a
 * model or not: at its due time, early when the note asks for it, or when its
 * snooze ends. One missed within the last day (the Mac was asleep) is listed with
 * its passed time, so it goes out right away. A fuzzy date ("due fri") fires at its
 * saved hour. A note with a thread shows its first few lines under the due time
 * (`threads`: note id → thread body), so the prep is there when it fires.
 */
export function remindersFor(
  notes: Note[],
  now: Date,
  tz: string,
  locale?: string,
  threads?: ReadonlyMap<string, string>,
): Reminder[] {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: tz, ...options });
  const time = format({ hour: "numeric", minute: "2-digit" });
  const dayAndTime = format({ weekday: "short", hour: "numeric", minute: "2-digit" });
  const day = format({ weekday: "short", month: "short", day: "numeric" });

  /** "9:00 AM", or "Tue 9:00 AM" when `shown` is another day; a day alone for fuzzy dates. */
  const dueText = (note: Note, shown: Date): string | null => {
    const due = note.due === null || note.due_confidence === "none" ? null : new Date(note.due);
    if (due === null || Number.isNaN(due.getTime())) return null;
    if (note.due_confidence !== "exact") return day.format(due);
    return sameDay(due, shown, tz) ? time.format(due) : dayAndTime.format(due);
  };

  const firstLine = (note: Note, snoozed: boolean, shown: Date): string => {
    const text = dueText(note, shown);
    if (snoozed) return text ? `Snoozed · due ${text}` : "Snoozed reminder";
    const ahead = Math.round((Date.parse(note.due ?? "") - shown.getTime()) / 60_000);
    if (note.due_confidence === "exact") {
      if (ahead < 0) return `Was due ${text}`;
      if (ahead > 0 && ahead < 12 * 60) return `Due ${text}, in ${describeMinutes(ahead)}`;
    }
    return `Due ${text}`;
  };

  return notes.flatMap((note): Reminder[] => {
    const next = nextReminder(note, now);
    if (!next) return [];
    const body = threads?.get(note.id);
    const preview = body ? previewLines(body, 3).map((line) => `• ${line}`) : [];
    // A missed one is read now, not when it should have gone out.
    const shown = next.at > now ? next.at : now;
    return [
      {
        id: note.id,
        at_ms: next.at.getTime(),
        title: note.title ?? note.raw_text,
        body: [firstLine(note, next.snoozed, shown), ...preview].join("\n"),
        kind: "reminder",
      },
    ];
  });
}

export interface SyncRemindersDeps {
  listNotes: () => Promise<Note[]>;
  /** Threads, for a preview of each in its reminder. Without it, reminders show the due time only. */
  listThreads?: () => Promise<Thread[]>;
  /** Replaces the whole native schedule (see notifications.rs). */
  setSchedule: (reminders: Reminder[]) => Promise<void>;
  /** The daily digest settings; without it there is no digest. */
  digest?: () => Promise<DigestSettings>;
  now?: () => Date;
  timeZone?: () => string;
  log?: (message: string) => void;
}

export interface SyncReminders {
  (): Promise<void>;
  /** Call when a notification went out, so a digest isn't counted as missed. */
  fired: (id: string) => void;
}

/**
 * Recomputes every reminder (and the next daily digest) from the database and
 * hands the full list to the native scheduler, which adds, moves and cancels as
 * needed. Call it on startup and after any note changes. Never throws.
 */
export function createSyncReminders(deps: SyncRemindersDeps): SyncReminders {
  const now = deps.now ?? (() => new Date());
  const timeZone = deps.timeZone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const log = deps.log ?? ((m: string) => console.warn(`flow notifications: ${m}`));
  let running: Promise<void> = Promise.resolve();
  /** When the digest handed to the scheduler goes out; null once it has. */
  let digestAt: number | null = null;

  /** Today's digest if its time passed unsent (the Mac was asleep), else the next one. */
  function digestToSend(notes: Note[], settings: DigestSettings, at: Date, tz: string) {
    if (settings.enabled && digestAt !== null && digestAt <= at.getTime()) {
      const content = sameDay(new Date(digestAt), at, tz) ? digestFor(notes, at, tz) : null;
      if (content) {
        return { id: DIGEST_ID, at_ms: digestAt, ...content, kind: "digest" } satisfies Reminder;
      }
    }
    const next = nextDigest(notes, settings, at, tz);
    digestAt = next?.at_ms ?? null;
    return next;
  }

  async function sync() {
    try {
      const notes = await deps.listNotes();
      const at = now();
      const tz = timeZone();
      const threads = await deps.listThreads?.().catch((err: unknown) => {
        log(`could not read threads: ${err instanceof Error ? err.message : String(err)}`);
        return [];
      });
      const bodies = new Map((threads ?? []).map((t) => [t.note_id, t.body]));
      const reminders = remindersFor(notes, at, tz, undefined, bodies);
      const settings = await deps.digest?.().catch((err: unknown) => {
        log(`could not read digest settings: ${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      });
      const digest = settings ? digestToSend(notes, settings, at, tz) : null;
      await deps.setSchedule(digest ? [...reminders, digest] : reminders);
    } catch (err) {
      log(`could not update reminders: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Run one sync at a time, in call order, so an older list never wins.
  const run = () => {
    running = running.then(sync);
    return running;
  };
  return Object.assign(run, {
    fired(id: string) {
      if (id === DIGEST_ID) digestAt = null;
    },
  });
}
