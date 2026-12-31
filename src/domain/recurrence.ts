import type { DueConfidence, Note, Recurrence } from "./note";
import { DEFAULT_DUE_HOUR, zonedTimeToUtc, zonedWallClock, type WallClock } from "./time";

/**
 * Repeating notes. Detection reads plain phrases ("every monday", "daily",
 * "on weekdays") and the next due date is wall-clock math in the user's zone.
 * Pure and deterministic: `now` and `tz` are always passed in.
 */

const WEEKDAY = "(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?";

/** Phrase patterns, strongest first. Each names one rule. */
const PATTERNS: readonly [RegExp, Recurrence][] = [
  [/\b(?:every|each)\s+week\s?days?\b|\b(?:on\s+)?weekdays\b/i, "weekdays"],
  [/\b(?:every|each)\s+(?:day|morning|evening|night)\b/i, "daily"],
  [new RegExp(`\\b(?:every|each)\\s+${WEEKDAY}\\b|\\bon\\s+${WEEKDAY}s\\b`, "i"), "weekly"],
  [/\b(?:every|each)\s+week\b/i, "weekly"],
  [/\b(?:every|each)\s+month\b/i, "monthly"],
  [/\b(?:every|each)\s+year\b/i, "yearly"],
  // "water plants weekly", "pay rent monthly on the 1st", but not "weekly report".
  [
    /\b(daily|weekly|monthly|yearly|annually)\b(?=\s*$|\s*[,.;!)]|\s+(?:on|at|by|from|in|before|after|until|starting)\b)/i,
    "daily",
  ],
];

const ADVERBS: Record<string, Recurrence> = {
  daily: "daily",
  weekly: "weekly",
  monthly: "monthly",
  yearly: "yearly",
  annually: "yearly",
};

export interface DetectedRecurrence {
  recurrence: Recurrence;
  /** The words that said so, as written. */
  matched_text: string;
}

/**
 * The repeat rule a note's text asks for, or null. Only clear phrases count;
 * "every other week" or "every 2 days" give null (the user can set it by hand).
 */
export function detectRecurrence(text: string): DetectedRecurrence | null {
  if (/\b(?:every|each)\s+(?:other|\d+)\b/i.test(text)) return null;
  for (const [pattern, rule] of PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const adverb = match[1]?.toLowerCase();
    return {
      recurrence: adverb ? (ADVERBS[adverb] ?? rule) : rule,
      matched_text: match[0],
    };
  }
  return null;
}

/**
 * `title` without the repeat phrase (and a dangling "every"), e.g. "Take out
 * trash every monday" → "Take out trash". Unchanged if nothing would be left.
 */
export function stripRecurrenceFromTitle(title: string): string {
  const found = detectRecurrence(title);
  if (!found) return title;
  const kept = title
    .replace(found.matched_text, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s,;:–—-]+$/u, "");
  return kept.length > 0 ? kept : title;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `wall` moved on by one step of `rule` (calendar math, time of day kept). */
function step(wall: WallClock, rule: Recurrence, dayOfMonth: number): WallClock {
  const addDays = (w: WallClock, days: number): WallClock => {
    const d = new Date(Date.UTC(w.year, w.month - 1, w.day) + days * DAY_MS);
    return { ...w, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
  };
  switch (rule) {
    case "daily":
      return addDays(wall, 1);
    case "weekdays": {
      let next = addDays(wall, 1);
      for (;;) {
        const weekday = new Date(Date.UTC(next.year, next.month - 1, next.day)).getUTCDay();
        if (weekday !== 0 && weekday !== 6) return next;
        next = addDays(next, 1);
      }
    }
    case "weekly":
      return addDays(wall, 7);
    case "monthly": {
      const month = wall.month === 12 ? 1 : wall.month + 1;
      const year = wall.month === 12 ? wall.year + 1 : wall.year;
      return { ...wall, year, month, day: Math.min(dayOfMonth, daysInMonth(year, month)) };
    }
    case "yearly": {
      const year = wall.year + 1;
      return { ...wall, year, day: Math.min(dayOfMonth, daysInMonth(year, wall.month)) };
    }
  }
}

/** The occurrence after `at`, one step of `rule` on, at the same time of day in `tz`. */
export function stepOccurrence(at: Date, rule: Recurrence, tz: string): Date {
  const wall = zonedWallClock(at, tz);
  return zonedTimeToUtc(step(wall, rule, wall.day), tz);
}

export interface Occurrence {
  /** ISO 8601 instant. */
  due: string;
  due_confidence: Exclude<DueConfidence, "none">;
  /** The day of the month a monthly or yearly series belongs on; null for the others. */
  recurrence_day: number | null;
}

/**
 * When a repeating note without a due date is first due: the next 9:00 (skipping
 * the weekend for weekdays), so it reminds from the start.
 */
export function firstOccurrence(rule: Recurrence, now: Date, tz: string): Occurrence {
  const wall = { ...zonedWallClock(now, tz), hour: DEFAULT_DUE_HOUR, minute: 0, second: 0 };
  let at = zonedTimeToUtc(wall, tz);
  if (at <= now) at = stepOccurrence(at, "daily", tz);
  const { year, month, day } = zonedWallClock(at, tz);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (rule === "weekdays" && (weekday === 0 || weekday === 6)) at = stepOccurrence(at, rule, tz);
  return { due: at.toISOString(), due_confidence: "fuzzy", recurrence_day: null };
}

/**
 * When the next note of `note`'s series is due: the first step of its rule
 * after `now`, counted from its due date in `tz` (so a series ticked late
 * doesn't pile up missed ones). A series with no due date starts from today at
 * DEFAULT_DUE_HOUR. Null for a one-off note.
 */
export function nextOccurrence(note: Note, now: Date, tz: string): Occurrence | null {
  const rule = note.recurrence;
  if (rule === null) return null;
  const hasDue = note.due !== null && note.due_confidence !== "none";
  const start = hasDue ? new Date(note.due ?? "") : null;
  let wall: WallClock;
  if (start && !Number.isNaN(start.getTime())) {
    wall = zonedWallClock(start, tz);
  } else {
    wall = { ...zonedWallClock(now, tz), hour: DEFAULT_DUE_HOUR, minute: 0, second: 0 };
  }
  // The day the series started on, so the 31st comes back after February.
  const dayOfMonth = note.recurrence_day ?? wall.day;
  let at: Date;
  // A day's worth of steps for each year a daily series was left: plenty.
  let guard = 5000;
  do {
    wall = step(wall, rule, dayOfMonth);
    at = zonedTimeToUtc(wall, tz);
  } while (at.getTime() <= now.getTime() && --guard > 0);
  return {
    due: at.toISOString(),
    due_confidence: hasDue && note.due_confidence === "exact" ? "exact" : "fuzzy",
    recurrence_day: rule === "monthly" || rule === "yearly" ? dayOfMonth : null,
  };
}
