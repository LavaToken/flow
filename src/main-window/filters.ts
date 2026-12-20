import { dueState } from "../domain/due";
import type { Note } from "../domain/note";
import { zonedWallClock } from "../domain/time";
import { isUnsorted } from "./groups";

/** The quick filters above the list. One at a time; null shows everything. */
export const QUICK_FILTERS = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "high", label: "High urgency" },
  { key: "unsorted", label: "Unsorted" },
] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number]["key"];

export function isQuickFilter(value: string): value is QuickFilter {
  return QUICK_FILTERS.some((f) => f.key === value);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days from `now`'s calendar day to `at`'s in `tz` (0 = same day, -1 = yesterday). */
function dayOffset(at: Date, now: Date, tz: string): number {
  const a = zonedWallClock(at, tz);
  const b = zonedWallClock(now, tz);
  return Math.round(
    (Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / DAY_MS,
  );
}

function dueOf(note: Note): Date | null {
  if (note.due === null || note.due_confidence === "none") return null;
  const at = new Date(note.due);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * Whether `note` passes `filter` at `now` in `tz`. Overdue: a set time has
 * passed, or a day without a time has ended (see dueState). Today: due on today's date (earlier today included). This week: due
 * today or in the next six days, or overdue.
 */
export function matchesFilter(note: Note, filter: QuickFilter, now: Date, tz: string): boolean {
  switch (filter) {
    case "high":
      return note.urgency === 3;
    case "unsorted":
      return isUnsorted(note);
    default: {
      const due = dueOf(note);
      if (!due) return false;
      if (filter === "overdue") return dueState(note, now, tz) === "overdue";
      const days = dayOffset(due, now, tz);
      if (filter === "today") return days === 0;
      return days <= 6;
    }
  }
}

/** Lowercase words of `query`, ignoring extra spaces. */
function words(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Whether every word of `query` appears in the note's title, what was typed or
 * `extra` (its thread's text), case-insensitive. An empty query matches everything.
 */
export function matchesQuery(note: Note, query: string, extra = ""): boolean {
  const wanted = words(query);
  if (wanted.length === 0) return true;
  const text = `${note.title ?? ""}\n${note.raw_text}\n${extra}`.toLowerCase();
  return wanted.every((w) => text.includes(w));
}

/**
 * The first line of `extra` (a thread's text) holding a word of `query`, when
 * the note's own title and text don't match it alone: shown under the row so
 * the user sees why it matched. Null otherwise.
 */
export function threadSnippet(note: Note, query: string, extra: string): string | null {
  const wanted = words(query);
  if (wanted.length === 0 || extra === "" || matchesQuery(note, query)) return null;
  return (
    extra.split("\n").find((line) => wanted.some((w) => line.toLowerCase().includes(w))) ?? null
  );
}

export interface ListFilter {
  query: string;
  filter: QuickFilter | null;
}

/** `threadText` gives a note's thread text, so search covers threads too. */
export function filterNotes(
  notes: Note[],
  list: ListFilter,
  now: Date,
  tz: string,
  threadText: (id: string) => string = () => "",
): Note[] {
  return notes.filter(
    (n) =>
      matchesQuery(n, list.query, threadText(n.id)) &&
      (list.filter === null || matchesFilter(n, list.filter, now, tz)),
  );
}

/** How many open notes each quick filter would show. */
export function filterCounts(notes: Note[], now: Date, tz: string): Record<QuickFilter, number> {
  const counts = Object.fromEntries(QUICK_FILTERS.map((f) => [f.key, 0])) as Record<
    QuickFilter,
    number
  >;
  for (const note of notes) {
    if (note.status !== "open") continue;
    for (const { key } of QUICK_FILTERS) if (matchesFilter(note, key, now, tz)) counts[key] += 1;
  }
  return counts;
}
