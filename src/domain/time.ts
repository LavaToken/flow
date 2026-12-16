/** Time-zone math with Intl only (no dependencies), shared by the LLM layer and the UI. */

/** Hour (local time) used when a note names a day but no time, e.g. "due fri". */
export const DEFAULT_DUE_HOUR = 9;

export interface WallClock {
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

/** The wall-clock time in `tz` at `instant` (seconds included, milliseconds dropped). */
export function zonedWallClock(instant: Date, tz: string): WallClock {
  const local = new Date(instant.getTime() + offsetMinutes(instant, tz) * 60_000);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    second: local.getUTCSeconds(),
  };
}
