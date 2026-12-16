import type { Note } from "./note";
import { zonedWallClock } from "./time";

/**
 * Where a note's due date stands at `now`: `overdue`, `today` or null (later,
 * or no due date). A day without a time ("due wed", stored as fuzzy at 09:00)
 * is due all that day: it is `today` until the day ends, never overdue on it.
 * A set time is overdue once it passes. Pure: `now` and `tz` are passed in.
 */
export type DueState = "overdue" | "today" | null;

const dayNumber = (instant: Date, tz: string) => {
  const w = zonedWallClock(instant, tz);
  return Date.UTC(w.year, w.month - 1, w.day) / 86_400_000;
};

export function dueState(note: Note, now: Date, tz: string): DueState {
  if (note.due === null || note.due_confidence === "none") return null;
  const due = new Date(note.due);
  if (Number.isNaN(due.getTime())) return null;
  const days = dayNumber(due, tz) - dayNumber(now, tz);
  if (days < 0) return "overdue";
  if (days > 0) return null;
  return note.due_confidence === "exact" && due < now ? "overdue" : "today";
}
