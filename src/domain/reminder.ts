import type { Note } from "./note";

/**
 * When a note's reminder goes out: at its due time, `remind_before` minutes
 * ahead of it, or when a snooze ends. Pure: `now` is passed in.
 */

/** A reminder missed by less than this (the Mac was asleep, flow was closed) still goes out. */
export const LATE_MS = 24 * 60 * 60 * 1000;

const ms = (iso: string | null): number | null => {
  const at = iso === null ? NaN : Date.parse(iso);
  return Number.isNaN(at) ? null : at;
};

/** The reminder time the note asks for, snoozes and what was already sent aside. Null without a due date. */
export function reminderTime(
  note: Pick<Note, "due" | "due_confidence" | "remind_before">,
): Date | null {
  const due = note.due_confidence === "none" ? null : ms(note.due);
  return due === null ? null : new Date(due - (note.remind_before ?? 0) * 60_000);
}

/**
 * The next reminder to send for `note`, or null when there is none left. Its time
 * may have passed, by less than LATE_MS, when it was missed. A reminder time that
 * was already over when it was set ("remind me an hour before" 30 minutes ahead)
 * falls back to the due time.
 */
export function nextReminder(note: Note, now: Date): { at: Date; snoozed: boolean } | null {
  if (note.status !== "open") return null;
  const sent = ms(note.reminded_at) ?? -Infinity;
  const oldest = now.getTime() - LATE_MS;

  const snooze = ms(note.snoozed_until);
  if (snooze !== null && (snooze > now.getTime() || (sent < snooze && snooze > oldest))) {
    return { at: new Date(snooze), snoozed: true };
  }

  const lead = reminderTime(note)?.getTime();
  const due = ms(note.due);
  if (lead === undefined || due === null) return null;
  const armed = ms(note.armed_at ?? note.created_at) ?? -Infinity;
  const at = lead > armed ? lead : due;
  if (at <= armed || at <= sent || at <= oldest) return null;
  return { at: new Date(at), snoozed: false };
}

/** The choices offered for `remind_before`, in minutes. */
export const REMIND_OPTIONS = [10, 30, 60, 120, 1440] as const;

/** "30 min before", "1 hour before", "1 day before", "2 h 30 min before"; "after" when negative. */
export function describeRemindBefore(minutes: number): string {
  const total = Math.abs(minutes);
  const side = minutes < 0 ? "after" : "before";
  return `${describeMinutes(total)} ${side}`;
}

/** "30 min", "1 hour", "2 hours", "1 h 30 min", "1 day". */
export function describeMinutes(total: number): string {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (total >= 1440 && total % 1440 === 0) return plural(total / 1440, "day");
  if (total < 60) return `${total} min`;
  if (total % 60 === 0) return plural(total / 60, "hour");
  if (total < 1440) return `${Math.floor(total / 60)} h ${total % 60} min`;
  const days = Math.floor(total / 1440);
  const hours = Math.round((total % 1440) / 60);
  return hours === 0 ? plural(days, "day") : `${days} d ${hours} h`;
}
