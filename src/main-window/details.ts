import type { DueEdit, NoteDetails } from "../db/notes";
import type { Domain, Note, Recurrence, Urgency } from "../domain/note";
import { firstOccurrence } from "../domain/recurrence";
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
  /** "" for a one-off note. */
  recurrence: Recurrence | "";
  /** Minutes the reminder goes out ahead of the due time; null for at the due time. */
  remind_before: number | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Where "Add time" starts: the hour a day without a time is stored at. */
export const DEFAULT_TIME = `${pad(DEFAULT_DUE_HOUR)}:00`;

/** The panel's starting values for `note`, with the due date shown in `tz`. */
export function draftFromNote(note: Note, tz: string): DetailsDraft {
  let date = "";
  let time = "";
  if (note.due !== null && note.due_confidence !== "none") {
    const wall = zonedWallClock(new Date(note.due), tz);
    date = `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`;
    if (note.due_confidence === "exact") time = `${pad(wall.hour)}:${pad(wall.minute)}`;
  }
  return {
    title: noteLabel(note),
    date,
    time,
    domain: note.domain ?? "",
    urgency: note.urgency,
    recurrence: note.recurrence ?? "",
    remind_before: note.remind_before,
  };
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

/** The day it is in `tz` at `now`, plus `days`, as `YYYY-MM-DD`. */
export function dayInZone(now: Date, tz: string, days = 0): string {
  const wall = zonedWallClock(now, tz);
  return new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days)).toISOString().slice(0, 10);
}

/**
 * `draft` with a day filled in when it has a time but no date: the next time the
 * clock shows that time in `tz` (today if it's still ahead of `now`, else tomorrow).
 */
export function withDayForTime(draft: DetailsDraft, now: Date, tz: string): DetailsDraft {
  if (draft.date !== "" || draft.time === "") return draft;
  const wall = zonedWallClock(now, tz);
  const nowTime = `${pad(wall.hour)}:${pad(wall.minute)}`;
  return { ...draft, date: dayInZone(now, tz, draft.time > nowTime ? 0 : 1) };
}

/**
 * The fields to write for `draft`, leaving out the ones the user didn't change
 * (so an untouched fuzzy due stays fuzzy and an untouched title stays empty).
 * A repeat picked for a note without a date gets its first one, counted from `now`,
 * so it reminds from the start. Throws RangeError for a blank title or an unreadable date.
 */
export function detailsToSave(note: Note, draft: DetailsDraft, tz: string, now: Date): NoteDetails {
  const start = draftFromNote(note, tz);
  const details: NoteDetails = {};
  const title = draft.title.trim();
  if (title !== start.title) {
    if (title === "") throw new RangeError("A title can't be empty.");
    details.title = title;
  }
  if (draft.domain !== start.domain) details.domain = draft.domain === "" ? null : draft.domain;
  if (draft.urgency !== start.urgency) details.urgency = draft.urgency;
  if (draft.recurrence !== start.recurrence)
    details.recurrence = draft.recurrence === "" ? null : draft.recurrence;
  if (draft.date !== start.date || draft.time !== start.time) {
    const due = dueFromDraft(draft.date, draft.time, tz);
    if (due === undefined) throw new RangeError("That date or time isn't valid.");
    details.due = due;
  } else if (details.recurrence && draft.date === "") {
    const { due, due_confidence } = firstOccurrence(details.recurrence, now, tz);
    details.due = { due, due_confidence };
  }
  if (draft.remind_before !== start.remind_before && details.due !== null) {
    details.remind_before = draft.remind_before;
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
    draft.recurrence !== start.recurrence ||
    draft.remind_before !== start.remind_before ||
    draft.date !== start.date ||
    draft.time !== start.time
  );
}

/** `note` with `details` applied, as the repository would store it (for optimistic updates). */
export function applyDetails(note: Note, details: NoteDetails): Note {
  const next: Note = { ...note };
  if (details.title !== undefined) next.title = details.title?.trim() ?? null;
  if (details.domain !== undefined) next.domain = details.domain;
  if (details.urgency !== undefined) next.urgency = details.urgency;
  if (details.recurrence !== undefined) next.recurrence = details.recurrence;
  if (details.due !== undefined) {
    next.due = details.due?.due ?? null;
    next.due_confidence = details.due?.due_confidence ?? "none";
    if (details.due === null) next.remind_before = null;
  }
  if (details.remind_before !== undefined) next.remind_before = details.remind_before;
  if (details.due !== undefined || details.remind_before !== undefined) next.snoozed_until = null;
  if (details.snoozed_until !== undefined) next.snoozed_until = details.snoozed_until;
  return next;
}

/** The details that put `note` back the way it was before `details` were saved (for undo). */
export function inverseDetails(note: Note, details: NoteDetails): NoteDetails {
  const back: NoteDetails = {};
  if (details.title !== undefined) back.title = note.title;
  if (details.domain !== undefined) back.domain = note.domain;
  if (details.urgency !== undefined) back.urgency = note.urgency;
  if (details.recurrence !== undefined) back.recurrence = note.recurrence;
  if (details.due !== undefined) {
    back.due =
      note.due === null || note.due_confidence === "none"
        ? null
        : { due: note.due, due_confidence: note.due_confidence };
  }
  if (details.due !== undefined || details.remind_before !== undefined) {
    back.remind_before = note.remind_before;
  }
  if (details.due !== undefined || details.recurrence !== undefined) {
    back.recurrence_day = note.recurrence_day;
  }
  if (
    details.due !== undefined ||
    details.remind_before !== undefined ||
    details.snoozed_until !== undefined
  ) {
    back.snoozed_until = note.snoozed_until;
  }
  return back;
}

/** A short past-tense description of an edit, for the undo toast. */
export function describeDetails(details: NoteDetails): string {
  // A repeat may bring a first date along, and a date its snooze and early reminder.
  const keys = Object.keys(details).filter(
    (k) =>
      !("recurrence" in details && k === "due" && details.due) &&
      !("due" in details && (k === "snoozed_until" || k === "remind_before")),
  );
  if (keys.length !== 1) return "Edited";
  switch (keys[0]) {
    case "title":
      return "Renamed";
    case "domain":
      return "Moved";
    case "urgency":
      return "Changed urgency of";
    case "due":
      return "Changed date of";
    case "recurrence":
      return "Changed repeat of";
    case "remind_before":
      return "Changed reminder of";
    case "snoozed_until":
      return details.snoozed_until === null ? "Woke" : "Snoozed";
    default:
      return "Edited";
  }
}
