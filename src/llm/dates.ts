import * as chrono from "chrono-node";
import type { DueConfidence } from "../domain/note";

/** Hour (local time) used when a note names a day but no time, e.g. "due fri". */
export const DEFAULT_DUE_HOUR = 9;

export interface ExtractedDue {
  /** UTC ISO 8601 instant, or null when no date was found. */
  due: string | null;
  due_confidence: DueConfidence;
  /** The text chrono matched, e.g. "fri" or "tomorrow at 3pm". */
  matched_text: string | null;
}

const NO_DUE: ExtractedDue = { due: null, due_confidence: "none", matched_text: null };

/** The LLM's guess for a clock time written without am/pm ("call at 3:30" → pm). */
export type Meridiem = "am" | "pm";

/** Throws RangeError for an unknown IANA time zone. */
export function assertValidTimeZone(tz: string): void {
  new Intl.DateTimeFormat("en-US", { timeZone: tz });
}

/**
 * Finds the first date/time in `text`, interpreted relative to `now` in the
 * IANA time zone `tz`. Deterministic: the same inputs always give the same output.
 *
 * - A time is present ("3pm", "in 2 hours") → `exact`.
 * - Only a day is present ("fri", "next week", "dec 20") → `fuzzy`, at DEFAULT_DUE_HOUR
 *   local time (or later the same day if that has already passed).
 * - Nothing → `none`.
 *
 * `meridiem` is the LLM's guess for a clock time written without am/pm
 * ("call at 3:30" → pm). It only picks the half of the day; chrono still does
 * all date math, and an explicit "3:30am" or "15:30" always wins.
 */
export function extractDue(text: string, now: Date, tz: string, meridiem?: Meridiem): ExtractedDue {
  assertValidTimeZone(tz);

  const [result] = chrono.parse(
    text,
    { instant: now, timezone: offsetMinutes(now, tz) },
    { forwardDate: true },
  );
  if (!result) return NO_DUE;

  const start = result.start;
  const hasTime = start.isCertain("hour");

  let instant: Date;
  if (start.isCertain("timezoneOffset")) {
    // The note named its own zone ("3pm EST"); chrono already resolved it.
    instant = start.date();
  } else {
    // Rebuild the wall-clock time in `tz` ourselves so DST changes between
    // now and the due date are handled correctly.
    const day = {
      year: start.get("year") ?? 1970,
      month: start.get("month") ?? 1,
      day: start.get("day") ?? 1,
    };
    const at = (hour: number, minute: number, second = 0) =>
      zonedTimeToUtc({ ...day, hour, minute, second }, tz);

    const hour = start.get("hour") ?? 0;
    const minute = start.get("minute") ?? 0;
    const second = start.get("second") ?? 0;
    const guessHour =
      hasTime && meridiem && !start.isCertain("meridiem") && hour >= 1 && hour <= 12
        ? (hour % 12) + (meridiem === "pm" ? 12 : 0)
        : null;

    if (guessHour !== null && guessHour !== hour) {
      // chrono assumed the other half of the day. With no explicit date, take
      // the first matching time after `now`: today if still ahead, else chrono's day.
      const local = new Date(now.getTime() + offsetMinutes(now, tz) * 60_000);
      const today = {
        year: local.getUTCFullYear(),
        month: local.getUTCMonth() + 1,
        day: local.getUTCDate(),
      };
      const dateWritten = (["day", "weekday", "month", "year"] as const).some((c) =>
        start.isCertain(c),
      );
      const days = dateWritten ? [day] : [today, day];
      const candidates = days.map((d) =>
        zonedTimeToUtc({ ...d, hour: guessHour, minute, second }, tz),
      );
      instant =
        candidates.find((c) => c > now) ??
        candidates[candidates.length - 1] ??
        at(hour, minute, second);
    } else if (hasTime) {
      instant = at(hour, minute, second);
    } else {
      // A day without a time. Prefer DEFAULT_DUE_HOUR; for today ("tonight",
      // "due today") fall back to chrono's implied time, then end of day, so
      // a fuzzy due is never already in the past.
      const candidates = [
        at(DEFAULT_DUE_HOUR, 0),
        at(start.get("hour") ?? 0, start.get("minute") ?? 0),
        at(23, 59),
      ];
      instant = candidates.find((c) => c > now) ?? at(23, 59);
    }
  }

  return {
    due: instant.toISOString(),
    due_confidence: hasTime ? "exact" : "fuzzy",
    matched_text: result.text,
  };
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Minutes to add to UTC to get local time in `tz` at `instant` (e.g. -480 for PST). */
export function offsetMinutes(instant: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    value("hour"),
    value("minute"),
    value("second"),
  );
  const truncated = instant.getTime() - instant.getUTCMilliseconds();
  return Math.round((asUtc - truncated) / 60_000);
}

/** Converts a wall-clock time in `tz` to the UTC instant it names. */
export function zonedTimeToUtc(wall: WallClock, tz: string): Date {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  // Two passes settle the offset, including when the date sits across a DST change from `now`.
  let guess = naive - offsetMinutes(new Date(naive), tz) * 60_000;
  guess = naive - offsetMinutes(new Date(guess), tz) * 60_000;
  return new Date(guess);
}
