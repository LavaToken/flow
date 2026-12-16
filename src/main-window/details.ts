import type { DueEdit, NoteDetails } from "../db/notes";
import type { Domain, Note, Urgency } from "../domain/note";
import { DEFAULT_DUE_HOUR, zonedTimeToUtc, zonedWallClock } from "../domain/time";
import { noteLabel } from "./groups";

/** What the editor panel shows: plain strings, as the form fields hold them. */
export interface DetailsDraft {
  title: string;
  /** `YYYY-MM-DD` in the user's zone, or "" for no due date. */
  date: string;
  /** `HH:MM` (24-hour) in the user's zone, or "" for a day without a time. */
  time: string;
  /** "" for Unsorted. */
  domain: Domain | "";
  /** null when the user hasn't set one. */
  urgency: Urgency | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The panel's starting values for `note`, with the due date shown in `tz`. */
export function draftFromNote(note: Note, tz: string): DetailsDraft {
  let date = "";
  let time = "";
  if (note.due !== null && note.due_confidence !== "none") {
    const wall = zonedWallClock(new Date(note.due), tz);
    date = `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`;
    if (note.due_confidence === "exact") time = `${pad(wall.hour)}:${pad(wall.minute)}`;
  }
  return { title: noteLabel(note), date, time, domain: note.domain ?? "", urgency: note.urgency };
}

/**
 * The due date the user picked, as an instant in `tz`. A date and time is
 * `exact`; a date alone is `fuzzy` at 09:00 (as the spec does for "due fri");
 * no date clears it. Returns undefined for a date or time that doesn't parse.
 */
export function dueFromDraft(date: string, time: string, tz: string): DueEdit | null | undefined {
  if (date === "") return null;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = time === "" ? null : /^(\d{2}):(\d{2})/.exec(time);
  if (!d || (time !== "" && t === null)) return undefined;
  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const hour = t ? Number(t[1]) : DEFAULT_DUE_HOUR;
  const minute = t ? Number(t[2]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return undefined;
  return {
    due: zonedTimeToUtc({ year, month, day, hour, minute, second: 0 }, tz).toISOString(),
    due_confidence: t ? "exact" : "fuzzy",
  };
}

/**
 * The fields to write for `draft`, leaving out the ones the user didn't change
 * (so an untouched fuzzy due stays fuzzy and an untouched title stays empty).
 * Throws RangeError for a blank title or an unreadable date.
 */
export function detailsToSave(note: Note, draft: DetailsDraft, tz: string): NoteDetails {
  const start = draftFromNote(note, tz);
  const details: NoteDetails = {};
  const title = draft.title.trim();
  if (title !== start.title) {
    if (title === "") throw new RangeError("A title can't be empty.");
    details.title = title;
  }
  if (draft.domain !== start.domain) details.domain = draft.domain === "" ? null : draft.domain;
  if (draft.urgency !== start.urgency) details.urgency = draft.urgency;
  if (draft.date !== start.date || draft.time !== start.time) {
    const due = dueFromDraft(draft.date, draft.time, tz);
    if (due === undefined) throw new RangeError("That date or time isn't valid.");
    details.due = due;
  }
  return details;
}

/** True when `draft` differs from what `note` shows. */
export function isDirty(note: Note, draft: DetailsDraft, tz: string): boolean {
  const start = draftFromNote(note, tz);
  return (
    draft.title.trim() !== start.title ||
    draft.domain !== start.domain ||
    draft.urgency !== start.urgency ||
    draft.date !== start.date ||
    draft.time !== start.time
  );
}

/** `note` with `details` applied, as the repository would store it (for optimistic updates). */
export function applyDetails(note: Note, details: NoteDetails): Note {
  const next: Note = { ...note };
  if (details.title !== undefined) next.title = details.title.trim();
  if (details.domain !== undefined) next.domain = details.domain;
  if (details.urgency !== undefined) next.urgency = details.urgency;
  if (details.due !== undefined) {
    next.due = details.due?.due ?? null;
    next.due_confidence = details.due?.due_confidence ?? "none";
  }
  return next;
}
