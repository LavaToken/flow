import { RECURRENCE_LABELS } from "./note";
import type { When } from "./parser";
import { describeRemindBefore } from "./reminder";
import { zonedWallClock } from "./time";

const dayNumber = (at: Date, tz: string) => {
  const w = zonedWallClock(at, tz);
  return Date.UTC(w.year, w.month - 1, w.day) / 86_400_000;
};

const format = (at: Date, tz: string, locale: string | undefined, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { timeZone: tz, ...o }).format(at);

const clock = (at: Date, tz: string, locale?: string) =>
  format(at, tz, locale, { hour: "numeric", minute: "2-digit" });

/** "Today", "Tomorrow", "Friday" within a week, else "Fri, Jan 15". */
export function describeDay(at: Date, now: Date, tz: string, locale?: string): string {
  const days = dayNumber(at, tz) - dayNumber(now, tz);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1 && days < 7) return format(at, tz, locale, { weekday: "long" });
  return format(at, tz, locale, { weekday: "short", month: "short", day: "numeric" });
}

/**
 * What flow understood from a text, in a few words: "Tomorrow 9:00 AM, reminder
 * 7:00 AM", "Friday", "Every day, from Tomorrow 9:00 AM". Null without a date. Pure.
 */
export function describeWhen(when: When, now: Date, tz: string, locale?: string): string | null {
  if (when.due === null || when.due_confidence === "none") return null;
  const due = new Date(when.due);
  const day = describeDay(due, now, tz, locale);
  const at = when.due_confidence === "exact" ? `${day} ${clock(due, tz, locale)}` : day;
  const parts = [when.recurrence ? `${RECURRENCE_LABELS[when.recurrence]}, from ${at}` : at];
  if (when.remind_before) {
    const remind = new Date(due.getTime() - when.remind_before * 60_000);
    const sameDay = dayNumber(remind, tz) === dayNumber(due, tz);
    parts.push(
      `reminder ${sameDay ? clock(remind, tz, locale) : describeRemindBefore(when.remind_before)}`,
    );
  }
  return parts.join(", ");
}

/** When a reminder goes out, for a tooltip: "Reminds you Tomorrow 8:30 AM". */
export function describeReminderAt(at: Date, now: Date, tz: string, locale?: string): string {
  return `Reminds you ${describeDay(at, now, tz, locale)} ${clock(at, tz, locale)}`;
}
