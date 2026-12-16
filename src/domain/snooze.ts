import type { Note } from "./note";
import { DEFAULT_DUE_HOUR, zonedTimeToUtc, zonedWallClock } from "./time";

/**
 * Snoozing: the reminder comes back later and the note sinks in the crop-out
 * window until then. Pure: `now` and `tz` are passed in.
 */
export const SNOOZE_OPTIONS = [
  { key: "10m", label: "10 minutes" },
  { key: "1h", label: "1 hour" },
  { key: "tomorrow", label: "Tomorrow morning" },
] as const;
export type SnoozeOption = (typeof SNOOZE_OPTIONS)[number]["key"];

export function isSnoozeOption(value: unknown): value is SnoozeOption {
  return SNOOZE_OPTIONS.some((o) => o.key === value);
}

const MINUTE_MS = 60_000;

/** When a snooze picked at `now` ends: in 10 minutes, an hour, or tomorrow at 9:00 in `tz`. */
export function snoozeUntil(option: SnoozeOption, now: Date, tz: string): Date {
  switch (option) {
    case "10m":
      return new Date(now.getTime() + 10 * MINUTE_MS);
    case "1h":
      return new Date(now.getTime() + 60 * MINUTE_MS);
    case "tomorrow": {
      const today = zonedWallClock(now, tz);
      const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
      return zonedTimeToUtc(
        {
          year: tomorrow.getUTCFullYear(),
          month: tomorrow.getUTCMonth() + 1,
          day: tomorrow.getUTCDate(),
          hour: DEFAULT_DUE_HOUR,
          minute: 0,
          second: 0,
        },
        tz,
      );
    }
  }
}

/** The instant `note` wakes, if it is snoozed past `now`; else null. */
export function snoozedUntil(note: Note, now: Date): Date | null {
  if (note.snoozed_until === null) return null;
  const at = new Date(note.snoozed_until);
  return Number.isNaN(at.getTime()) || at <= now ? null : at;
}

/** "3:40 PM" later today, else "Thu 9:00 AM". */
export function formatSnooze(until: Date, now: Date, tz: string, locale?: string): string {
  const a = zonedWallClock(until, tz);
  const b = zonedWallClock(now, tz);
  const sameDay = a.year === b.year && a.month === b.month && a.day === b.day;
  return new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    ...(sameDay ? {} : { weekday: "short" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(until);
}
