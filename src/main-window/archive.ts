import { ARCHIVE_DAYS, type Note } from "../domain/note";

/** How long a ticked note stays in the list (ms), so a mistaken tick can be undone. */
export const ARCHIVE_DELAY_MS = 5000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Done notes, most recently archived first. */
export function archivedNotes(notes: Note[]): Note[] {
  return notes
    .filter((n) => n.status === "done")
    .sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? ""));
}

/** Whole days until an archived note is deleted (at least 1 while it's still here). */
export function daysLeft(note: Note, now: Date): number {
  const doneAt = note.done_at ? Date.parse(note.done_at) : now.getTime();
  const left = (doneAt + ARCHIVE_DAYS * DAY_MS - now.getTime()) / DAY_MS;
  return Math.max(1, Math.ceil(left));
}

export function daysLeftLabel(note: Note, now: Date): string {
  const days = daysLeft(note, now);
  return days === 1 ? "Deleted tomorrow" : `Deleted in ${days} days`;
}
