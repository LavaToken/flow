import type { Settings } from "../enrichment/settings";
import type { Note } from "../domain/note";
import { rankNotes } from "../domain/relevance";
import { snoozedUntil } from "../domain/snooze";
import { zonedTimeToUtc, zonedWallClock } from "../domain/time";
import type { Reminder } from "./schedule";

/** The daily digest notification. Its id never clashes with a note's (UUIDs). */
export const DIGEST_ID = "flow-digest";

export interface DigestSettings {
  enabled: boolean;
  /** Local time of day, `HH:MM` (24-hour). */
  time: string;
}

export const DEFAULT_DIGEST: DigestSettings = { enabled: true, time: "08:00" };

/** The digest settings in settings.json, defaults filled in. */
export function digestSettings(settings: Settings): DigestSettings {
  return {
    enabled: settings.digest?.enabled ?? DEFAULT_DIGEST.enabled,
    time: settings.digest?.time ?? DEFAULT_DIGEST.time,
  };
}

/** Days ahead to look for a digest with something in it. */
const LOOKAHEAD_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Notes named in the body. */
const NAMED = 3;

const sameDay = (a: Date, b: Date, tz: string) => {
  const x = zonedWallClock(a, tz);
  const y = zonedWallClock(b, tz);
  return x.year === y.year && x.month === y.month && x.day === y.day;
};

/**
 * What the digest sent at `at` says: open notes overdue by then and those due
 * later that day (in `tz`), most relevant named first. Snoozed notes wait for
 * their own reminder. Null when there is nothing to say.
 */
export function digestFor(
  notes: readonly Note[],
  at: Date,
  tz: string,
): { title: string; body: string } | null {
  const overdue: Note[] = [];
  const today: Note[] = [];
  for (const note of notes) {
    if (note.status !== "open" || note.due === null || note.due_confidence === "none") continue;
    if (snoozedUntil(note, at)) continue;
    const due = new Date(note.due);
    if (Number.isNaN(due.getTime())) continue;
    if (due < at) overdue.push(note);
    else if (sameDay(due, at, tz)) today.push(note);
  }
  const total = overdue.length + today.length;
  if (total === 0) return null;
  const counts = [
    overdue.length > 0 ? `${overdue.length} overdue` : null,
    today.length > 0 ? `${today.length} due today` : null,
  ].filter(Boolean);
  const named = rankNotes([...overdue, ...today], at, NAMED).map((n) => n.title ?? n.raw_text);
  const more = total > named.length ? `, +${total - named.length} more` : "";
  return { title: `Today: ${counts.join(", ")}`, body: `${named.join(" · ")}${more}` };
}

/** `HH:MM` → [hour, minute], or null. */
function parseTime(time: string): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour <= 23 && minute <= 59 ? [hour, minute] : null;
}

/**
 * The next digest worth sending: the first time of day after `now` (within two
 * weeks) whose digest has something in it, as a reminder. Content is worked out
 * for that moment, so notes that turn overdue by then count. Null when off or
 * there's nothing ahead; any change to the notes schedules again.
 */
export function nextDigest(
  notes: readonly Note[],
  settings: DigestSettings,
  now: Date,
  tz: string,
): Reminder | null {
  if (!settings.enabled) return null;
  const time = parseTime(settings.time);
  if (!time) return null;
  const today = zonedWallClock(now, tz);
  for (let d = 0; d <= LOOKAHEAD_DAYS; d++) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day) + d * DAY_MS);
    const at = zonedTimeToUtc(
      {
        year: day.getUTCFullYear(),
        month: day.getUTCMonth() + 1,
        day: day.getUTCDate(),
        hour: time[0],
        minute: time[1],
        second: 0,
      },
      tz,
    );
    if (at <= now) continue;
    const content = digestFor(notes, at, tz);
    if (content) return { id: DIGEST_ID, at_ms: at.getTime(), ...content, kind: "digest" };
  }
  return null;
}
