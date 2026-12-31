import * as chrono from "chrono-node";
import type { Recurrence } from "../domain/note";
import type { When } from "../domain/parser";
import { detectRecurrence, stepOccurrence } from "../domain/recurrence";
import {
  DEFAULT_DUE_HOUR,
  offsetMinutes,
  zonedTimeToUtc,
  zonedWallClock,
  type WallClock,
} from "../domain/time";
import { maskFalseDates } from "./falseDates";
import { cutPhrase, findRemindPhrase, remindLeadBefore } from "./remindPhrase";

export { DEFAULT_DUE_HOUR, offsetMinutes, zonedTimeToUtc };

/** The LLM's guess for a clock time written without am/pm ("call at 3:30" → pm). */
export type Meridiem = "am" | "pm";

export interface WhenReading extends When {
  /** The words the due date came from, e.g. "fri" or "tomorrow at 3pm"; null when there are none. */
  matched_text: string | null;
  /** The note without its "remind me…" phrase; the note itself when it has none. */
  task_text: string;
  /** Phrases that look like dates but aren't ("sun cream"), to keep in the title. */
  keep: string[];
}

export type ExtractedDue = Pick<WhenReading, "due" | "due_confidence" | "matched_text">;

/** Throws RangeError for an unknown IANA time zone. */
export function assertValidTimeZone(tz: string): void {
  new Intl.DateTimeFormat("en-US", { timeZone: tz });
}

type Part = "morning" | "afternoon" | "evening" | "night";
/** The hour a part of the day stands for when no time is given. */
export const PART_HOURS: Record<Part, number> = {
  morning: DEFAULT_DUE_HOUR,
  afternoon: 15,
  evening: 20,
  night: 20,
};
/** "End of day". */
const EOD_HOUR = 17;

interface Day {
  year: number;
  month: number;
  day: number;
}

interface ClockTime {
  hour: number;
  minute: number;
  second: number;
  /** False when "3:30" could be either half of the day. */
  explicit: boolean;
}

/** One date or time mentioned in the note. */
interface Mention {
  index: number;
  text: string;
  /** A fixed instant ("in 2 hours", "4pm EST"); nothing else applies then. */
  instant: Date | null;
  /** The day, when one is written. */
  day: Day | null;
  /** The day was written as a weekday, so it may move on a week. */
  weekday: boolean;
  time: ClockTime | null;
  part: Part | null;
}

const addDays = (day: Day, days: number): Day => {
  const d = new Date(Date.UTC(day.year, day.month - 1, day.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
};
const dayNumber = (d: Day) => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000;
const weekdayOf = (d: Day) => new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A length of time, not a moment: "3 min eggs", "study for 2 hours". */
const DURATION =
  /^(?:for\s+)?(?:(?:about|around|~)\s*)?(?:[\d.]+|an?|one|two|three|four|five|six|seven|eight|nine|ten|half an?|a few|a couple(?: of)?|several)\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?|years?|yrs?|y)$/i;
const DATE_WORD_BEFORE =
  /\b(?:from|at|between|@|today|tonight|tomorrow|tmrw?|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?)\s*$/i;
const BARE_RANGE = /^\d{1,2}\s*(?:-|–|to|until|til)\s*\d{1,2}$/i;
const MOVING = /\b(?:re-?schedul|mov|push|shift|chang|postpon|bump|switch|delay)\w*\b/i;
const NOT_A_DAY_OF_MONTH =
  /^\s+(?!of\s+(?:the|this|every|each|next)\s+month\b)(?:floor|page|attempt|try|day|draft|row|place|street|st|ave|avenue|chapter|question|item|line|half|quarter|round|date|time|version|one|step|name|person|week|grade|meeting|class|exam|interview|option|part|section|paragraph|slide|problem|year|century|edition|base|birthday|anniversary|of\s+\p{L})/iu;

function partOf(text: string): Part | null {
  const m = /\b(morning|afternoon|evening|tonight|night)\b/i.exec(text)?.[1]?.toLowerCase();
  if (m === undefined) return null;
  return m === "tonight" || m === "night" ? "night" : (m as Part);
}

const COUNTS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  "a couple": 2,
  "a couple of": 2,
  "a few": 3,
};
/** "two weeks from", "3 days before", "a week after": moves the day written next. */
const SHIFT = new RegExp(
  `\\b(\\d{1,3}|${Object.keys(COUNTS)
    .sort((a, b) => b.length - a.length)
    .join("|")})\\s+(day|week|month)s?\\s+(from|after|before)\\s+(?!now\\b)(?:the\\s+)?`,
  "gi",
);

function shiftDay(day: Day, count: number, unit: string): Day {
  if (unit !== "month") return addDays(day, unit === "week" ? count * 7 : count);
  const first = new Date(Date.UTC(day.year, day.month - 1 + count, 1));
  const [year, month] = [first.getUTCFullYear(), first.getUTCMonth() + 1];
  return { year, month, day: Math.min(day.day, daysInMonth(year, month)) };
}

/** The dates and times in `text`, with "two weeks from friday" counted from that Friday. */
function findMentions(text: string, now: Date, tz: string): Mention[] {
  // Read the day without its "two weeks from", then move it.
  const shifts = [...text.matchAll(SHIFT)];
  let plain = text;
  for (const m of shifts) {
    const end = m.index + m[0].length;
    plain = plain.slice(0, m.index) + " ".repeat(m[0].length) + plain.slice(end);
  }
  return readMentions(plain, now, tz).map((mention) => {
    const shift = shifts.find((m) => m.index + m[0].length === mention.index);
    if (!shift || !mention.day) return mention;
    const amount = (shift[1] ?? "").toLowerCase();
    const count = COUNTS[amount] ?? Number(amount);
    const sign = shift[3]?.toLowerCase() === "before" ? -1 : 1;
    return {
      ...mention,
      index: shift.index,
      text: shift[0] + mention.text,
      day: shiftDay(mention.day, sign * count, (shift[2] ?? "").toLowerCase()),
      weekday: false,
    };
  });
}

/** Everything in `text` chrono-node or the extra rules below read as a date or time. */
function readMentions(text: string, now: Date, tz: string): Mention[] {
  const today = zonedWallClock(now, tz);
  const found: Mention[] = [];
  const blank = { instant: null, day: null, weekday: false, time: null, part: null };
  const overlaps = (index: number, length: number) =>
    found.some((f) => index < f.index + f.text.length && f.index < index + length);
  const add = (pattern: RegExp, read: (m: RegExpExecArray) => Partial<Mention> | null) => {
    for (const m of text.matchAll(pattern)) {
      // A leading connector is matched for context only: the mention is the rest.
      const lead = m.groups?.["lead"]?.length ?? 0;
      const words = m[0].slice(lead);
      if (overlaps(m.index + lead, words.length)) continue;
      const mention = read(m);
      if (mention) found.push({ ...blank, index: m.index + lead, text: words, ...mention });
    }
  };

  add(/\b(?:the\s+)?day after tomorrow\b/gi, () => ({ day: addDays(today, 2) }));
  add(/\b(?:eod|cob|(?:by\s+)?(?:end of (?:the )?(?:work ?)?day|close of business))\b/gi, () => ({
    time: { hour: EOD_HOUR, minute: 0, second: 0, explicit: true },
  }));
  add(/\b(?:eow|end of (?:the |this )?week|this week)\b/gi, () => {
    const weekday = weekdayOf(today);
    // Friday; from Saturday on, Sunday.
    return { day: addDays(today, weekday === 0 ? 0 : weekday === 6 ? 1 : 5 - weekday) };
  });
  // "the 1st of every month", "first of the month", "last day of next month".
  add(
    /\b(?:the\s+)?(?:(?<n>\d{1,2})(?:st|nd|rd|th)|(?<first>first)|(?<last>last))(?:\s+day)?\s+of\s+(?<which>the|this|every|each|next)\s+month\b/gi,
    (m) => {
      const n = m.groups?.["last"] ? 31 : m.groups?.["first"] ? 1 : Number(m.groups?.["n"]);
      if (n < 1 || n > 31) return null;
      let { year, month } = today;
      const later = () => {
        [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
      };
      const day = () => Math.min(n, daysInMonth(year, month));
      if (m.groups?.["which"]?.toLowerCase() === "next" || day() < today.day) later();
      return { day: { year, month, day: day() } };
    },
  );
  add(/\beom\b/gi, () => ({ day: { ...today, day: daysInMonth(today.year, today.month) } }));

  // chrono compares days in the computer's own zone, so give it the note's clock time
  // there: the reading then never depends on where it runs.
  const clock = new Date(
    today.year,
    today.month - 1,
    today.day,
    today.hour,
    today.minute,
    today.second,
    now.getUTCMilliseconds(),
  );
  const shift = now.getTime() - clock.getTime();
  for (const r of chrono.parse(text, clock, { forwardDate: true })) {
    const mention = fromChrono(r, text, today, now, shift);
    if (mention && !overlaps(mention.index, mention.text.length)) found.push(mention);
  }

  // "on the 1st", "due the 15th", "pay bill 15th".
  add(
    /(?<lead>\b(?:on|by|before|due|until|from)\s+)?\b(?<the>the\s+)?(?<n>\d{1,2})(?:st|nd|rd|th)\b/gi,
    (m) => {
      const n = Number(m.groups?.["n"]);
      const after = text.slice(m.index + m[0].length);
      const led = m.groups?.["lead"] !== undefined || m.groups?.["the"] !== undefined;
      if (n < 1 || n > 31 || NOT_A_DAY_OF_MONTH.test(after)) return null;
      // Without "on" or "the" it has to end the phrase: "42nd street", "5th grade" don't.
      if (!led && !/^\s*(?:$|[,.;!)]|(?:at|by|for|every)\b)/i.test(after)) return null;
      if (m.groups?.["lead"] === undefined && m.groups?.["the"] !== undefined) {
        if (
          !/^\s*(?:$|[,.;!)]|(?:at|by|for|every|of (?:this|next|the|every|each))\b|\d)/i.test(after)
        )
          return null;
      }
      let { year, month } = today;
      if (n < today.day) [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
      while (daysInMonth(year, month) < n) month += 1;
      return { day: { year, month, day: n } };
    },
  );
  // "sundays", as in "call mom on sundays".
  add(/\bon\s+(sun|mon|tues|wednes|thurs|fri|satur)days\b/gi, (m) => {
    const names = ["sun", "mon", "tues", "wednes", "thurs", "fri", "satur"];
    const target = names.indexOf((m[1] ?? "").toLowerCase());
    return { day: addDays(today, (target - weekdayOf(today) + 7) % 7), weekday: true };
  });
  // "tonight 8", "mon 9", "submit by 5": a bare hour that ends the phrase.
  add(
    /(?<lead>\b(?:by|before|tonight|tomorrow|tmrw?|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?)\s+)(\d{1,2})(?=\s*(?:$|[,.;!)]))/gi,
    (m) => {
      const hour = Number(m[2]);
      if (hour < 1 || hour > 12) return null;
      return { time: { hour, minute: 0, second: 0, explicit: false } };
    },
  );
  return found.sort((a, b) => a.index - b.index);
}

function fromChrono(
  r: chrono.ParsedResult,
  note: string,
  today: WallClock,
  now: Date,
  shift: number,
): Mention | null {
  // "every 2 weeks" has no rule of its own: it is due in two weeks, once.
  const every = /\bevery\s*$/i.exec(note.slice(0, r.index));
  const index = every?.index ?? r.index;
  const text = note.slice(index, r.index) + r.text;
  const before = note.slice(0, index);
  // "push dentist from tuesday to thursday": the second day is the new one.
  const moved = MOVING.test(before) && (/^from\b/i.test(text) || /\bfrom\s*$/i.test(before));
  const start = r.end && moved ? r.end : r.start;
  if (DURATION.test(text) || /\b(?:before|ago|yesterday)\b/i.test(text)) return null;
  if (/^(?:right\s+)?now$/i.test(text) || /^last\b/i.test(text)) return null;
  const none = { index, text, instant: null, day: null, weekday: false, time: null, part: null };
  if (start.isCertain("timezoneOffset")) {
    // "in 2 hours" counts from the clock chrono was given.
    const at = start.date().getTime();
    if (start.tags().has("result/relativeDateAndTime")) {
      return { ...none, instant: new Date(at + shift) };
    }
    // "4pm EST" is a fixed moment: without a day, the next one.
    const DAY = 24 * 60 * 60 * 1000;
    const wait = at - now.getTime();
    const dated = (["day", "weekday", "month"] as const).some((c) => start.isCertain(c));
    const next = !dated ? wait - Math.floor(wait / DAY) * DAY : wait;
    return { ...none, instant: new Date(now.getTime() + next) };
  }

  const part = partOf(text);
  const hasTime = start.isCertain("hour");
  const weekday = start.isCertain("weekday") && !start.isCertain("day");
  let day: Day | null = null;
  if (start.isCertain("day") || start.isCertain("weekday")) {
    day = {
      year: start.get("year") ?? today.year,
      month: start.get("month") ?? today.month,
      day: start.get("day") ?? today.day,
    };
  } else if (start.isCertain("month") || start.isCertain("year")) {
    // "march" alone may be a verb or a name: it needs a lead-in or to end the note.
    const led = /\b(?:in|by|before|this|next|until|early|mid|late|end of|start of)\s*$/i.test(
      before,
    );
    const alone = /^\p{L}+$/u.test(text);
    if (alone && !led && note.slice(index + text.length).trim() !== "") return null;
    day = {
      year: start.get("year") ?? today.year,
      month: start.get("month") ?? 1,
      day: start.get("day") ?? 1,
    };
  }
  if (day && dayNumber(day) < dayNumber(today) && !/\bdue\s*$/i.test(before)) return null;

  if (!day && !hasTime) {
    // "in the morning", "this evening", "at night"; not "morning run".
    const led = /^this\b/i.test(text) || /\b(?:in the|at)\s*$/i.test(before);
    return part && led ? { ...none, part } : null;
  }
  // "3 to 5" is only a time next to "from", "at" or a day.
  if (hasTime && !day && BARE_RANGE.test(text.trim()) && !DATE_WORD_BEFORE.test(before)) {
    return null;
  }
  let hour = start.get("hour") ?? 0;
  // "6-7am", "11-1pm": am or pm written once, at the end, covers the start too, the
  // other half when that would start after it ends.
  const end = start === r.start && r.end?.isCertain("meridiem") ? r.end : null;
  const shared = end !== null && !start.isCertain("meridiem") && hour > 0;
  if (shared) {
    const minutes = (h: number, c: typeof start) => h * 60 + (c.get("minute") ?? 0);
    const until = end.get("hour") ?? 0;
    hour = (hour % 12) + (until >= 12 ? 12 : 0);
    if (minutes(hour, start) > minutes(until, end)) hour = (hour + 12) % 24;
  }
  // chrono reads "tonight at 2" as 2 pm.
  const small = part === "night" && hour > 12 && hour < 17 && !start.isCertain("meridiem");
  if (small && !/\b1[3-6]:/.test(text)) hour -= 12;
  const explicit =
    shared ||
    start.isCertain("meridiem") ||
    hour === 0 ||
    hour > 12 ||
    /\b(?:noon|midnight)\b/i.test(text) ||
    /\b0\d:\d\d/.test(text);
  return {
    ...none,
    day,
    weekday,
    part,
    time: hasTime
      ? { hour, minute: start.get("minute") ?? 0, second: start.get("second") ?? 0, explicit }
      : null,
  };
}

/** How sure we are that a mentioned day is when the note is due, not what it is about. */
function dueScore(m: Mention, text: string): number {
  const before = text.slice(0, m.index);
  const after = text.slice(m.index + m.text.length);
  let score = 0;
  if (
    /\b(?:due|by|before|deadline(?:\s+is)?|until|no later than)\s*(?:on|at|:)?\s*$/i.test(before)
  ) {
    score += 3;
  }
  if (MOVING.test(before) && /\b(?:to|until|till)\s+(?:the\s+)?$/i.test(before)) score += 5;
  if (/^['’]s\b/.test(after)) score -= 3;
  if (/\b(?:about|from|since|regarding|re|of)\s+(?:the\s+)?$/i.test(before)) score -= 2;
  return score;
}

const best = <T>(items: readonly T[], score: (item: T) => number): T | undefined =>
  items.reduce<T | undefined>(
    (top, item) => (top === undefined || score(item) > score(top) ? item : top),
    undefined,
  );

/** The one moment `mentions` add up to: the likeliest day, plus a time written elsewhere. */
function combine(mentions: readonly Mention[], text: string): Mention[] {
  const dated = mentions.filter((m) => m.day !== null || m.instant !== null);
  const loose = mentions.filter((m) => m.day === null && m.instant === null);
  const day = best(dated, (m) => dueScore(m, text));
  // "friday, prep for the 3pm class": that time belongs to the class. "Prep for the
  // 3pm class friday" and "friday the 3pm class" are one moment.
  const own = (m: Mention) =>
    day &&
    day.index < m.index &&
    /\b(?:for|about|before|after|re|regarding)\s+(?:(?:the|my|our|his|her|their)\s+)?$/i.test(
      text.slice(day.index + day.text.length, m.index),
    )
      ? 0
      : 1;
  const time = best(
    loose.filter((m) => m.time !== null),
    (m) => 10 * own(m) + dueScore(m, text),
  );
  if (!day) {
    const part = loose.find((m) => m.time === null);
    return [time, part].filter((m) => m !== undefined);
  }
  if (day.instant || day.time) return [day];
  const extra = time && own(time) ? time : loose.find((m) => m.part !== null && m.time === null);
  return extra ? [day, extra] : [day];
}

const MORNING_WORDS = /\b(?:wake|waking|alarm|sunrise|breakfast|stand-?up)\b/i;
/** Early on another day; "gym at 6" typed at noon is still this evening. */
const EARLY_WORDS = /\b(?:flight|fly|airport|jog|run|gym|workout|hike|commute|train|bus|ferry)\b/i;
const EVENING_WORDS =
  /\b(?:dinner|supper|drinks|cocktails|movies?|concert|party|happy hour|sunset|bedtime|date night)\b/i;

/** The half of the day the task itself suggests: "wake up 6:30", "dinner at 8". */
function halfFor(text: string, dated: boolean): Meridiem | undefined {
  const am = MORNING_WORDS.test(text) || (dated && EARLY_WORDS.test(text));
  const pm = EVENING_WORDS.test(text);
  return am === pm ? undefined : am ? "am" : "pm";
}

const WAKING = { from: 7, to: 23 };

interface Halves {
  /** The model's guess for a time without am or pm. */
  hint?: Meridiem | undefined;
  /** What the words of the task suggest (see halfFor). */
  usual?: Meridiem | undefined;
  /** "every day at 8" is a habit's hour (8 am), not the next 8 o'clock. */
  repeats?: boolean;
}

interface Resolved {
  at: Date;
  exact: boolean;
}

/** The instant a day, a time and a part of the day name together. */
function resolve(
  parts: readonly Mention[],
  now: Date,
  tz: string,
  { hint, usual, repeats = false }: Halves = {},
): Resolved | null {
  const fixed = parts.find((p) => p.instant !== null)?.instant;
  if (fixed) return { at: fixed, exact: true };
  const today = zonedWallClock(now, tz);
  const day = parts.find((p) => p.day !== null)?.day ?? null;
  const weekday = parts.some((p) => p.weekday);
  const time = parts.find((p) => p.time !== null)?.time ?? null;
  const part = parts.find((p) => p.part !== null)?.part ?? null;
  const at = (d: Day, hour: number, minute = 0, second = 0) =>
    zonedTimeToUtc({ year: d.year, month: d.month, day: d.day, hour, minute, second }, tz);
  const ahead = (list: readonly Date[]) => list.find((d) => d > now);

  if (!time) {
    const target = day ?? today;
    const first = part ? PART_HOURS[part] : DEFAULT_DUE_HOUR;
    const evening = part === "evening" || part === "night";
    // Later the same day if the usual hour has passed, so a day is never already over.
    const hours = [first, ...(evening ? [22] : [17, 20, 22])].filter((h) => h >= first);
    const later = ahead([...hours.map((h) => at(target, h)), at(target, 23, 59)]);
    if (!day && part === "morning" && at(today, first) <= now) {
      return { at: at(addDays(today, 1), first), exact: false };
    }
    return { at: later ?? at(target, 23, 59), exact: false };
  }

  const { minute, second } = time;
  const on = (d: Day, hour: number) => at(d, hour, minute, second);
  if (time.explicit) {
    if (day) {
      const instant = on(day, time.hour);
      // "thursday 9am" typed on a Thursday at 10 is next week's.
      if (weekday && instant <= now) return { at: on(addDays(day, 7), time.hour), exact: true };
      return { at: instant, exact: true };
    }
    const candidates = [on(today, time.hour), on(addDays(today, 1), time.hour)];
    return { at: ahead(candidates) ?? on(addDays(today, 1), time.hour), exact: true };
  }

  const am = time.hour % 12;
  const pm = am + 12;
  if (part === "night" && am < 5) {
    // "friday night at 12", "tonight at 2": past midnight.
    return { at: on(addDays(day ?? today, 1), am), exact: true };
  }
  // Only 4 to 11 have a usual half: a flight at 1 or a party at 12 says little.
  // Otherwise 1 to 6 and 12 are pm, 7 to 11 am.
  const suggested = am >= 4 ? usual : undefined;
  const likely: Meridiem = suggested ?? (am < 7 ? "pm" : "am");
  const half: Meridiem | undefined = part === "morning" ? "am" : part !== null ? "pm" : hint;
  if (day) {
    const guess = half ?? likely;
    const first = on(day, guess === "pm" ? pm : am);
    const other = on(day, guess === "pm" ? am : pm);
    if (first > now) return { at: first, exact: true };
    if (half === undefined && !weekday && other > now) return { at: other, exact: true };
    return { at: weekday ? on(addDays(day, 7), guess === "pm" ? pm : am) : first, exact: true };
  }
  const only = half ?? suggested ?? (repeats ? likely : undefined);
  const hours = only
    ? [only === "pm" ? pm : am]
    : [am, pm].filter((h) => h >= WAKING.from && h < WAKING.to);
  const tomorrow = addDays(today, 1);
  const candidates = [today, tomorrow].flatMap((d) => hours.map((h) => on(d, h)));
  return { at: ahead(candidates) ?? on(tomorrow, hours[0] ?? pm), exact: true };
}

/** The clock time in `m` that comes last before `due`: "remind me at 7" for 9 am is 7 am. */
function timeBefore(time: ClockTime, due: Date, sameDay: boolean, tz: string): Date {
  const dueDay = zonedWallClock(due, tz);
  const hours = time.explicit
    ? [time.hour]
    : [time.hour % 12, (time.hour % 12) + 12].filter((h) => h >= 6);
  const on = (d: Day, hour: number) =>
    zonedTimeToUtc(
      { year: d.year, month: d.month, day: d.day, hour, minute: time.minute, second: 0 },
      tz,
    );
  // A due day without a time: the reminder is simply on that day.
  if (sameDay) return on(dueDay, time.explicit ? time.hour : (hours.find((h) => h >= 7) ?? 9));
  const all = [dueDay, addDays(dueDay, -1)].flatMap((d) => hours.map((h) => on(d, h)));
  const earlier = all.filter((d) => d < due).sort((a, b) => b.getTime() - a.getTime());
  return earlier[0] ?? due;
}

const NOTHING = { due: null, due_confidence: "none", remind_before: null } as const;

/**
 * Reads everything a note says about time, relative to `now` in the IANA zone
 * `tz`: when it is due, how it repeats, and when to be reminded. No LLM, and
 * deterministic: the same inputs always give the same output.
 *
 * - A time is given ("3pm", "in 2 hours") → `exact`.
 * - Only a day ("fri", "dec 20") → `fuzzy`, at DEFAULT_DUE_HOUR; "tonight" and
 *   "friday evening" at 20:00 (see PART_HOURS).
 * - Several dates: the one that reads like a deadline ("due thursday", "move … to wed").
 * - A repeat without a date ("every day") starts at its next occurrence.
 * - "Remind me 30 minutes before" / "remind me at 7am" set `remind_before`.
 *
 * `meridiem` is the LLM's guess for a clock time written without am/pm. It only
 * picks the half of the day; "3:30am", "09:30", "noon" or "friday morning" win.
 */
export function readWhen(text: string, now: Date, tz: string, meridiem?: Meridiem): WhenReading {
  assertValidTimeZone(tz);
  const masked = maskFalseDates(text);
  let readable = masked.text;
  let task = text;
  const drop = (start: number, end: number) => {
    readable = readable.slice(0, start) + " ".repeat(end - start) + readable.slice(end);
    task = cutPhrase(text, start, end);
  };

  const phrase = findRemindPhrase(readable);
  if (phrase) drop(phrase.index, phrase.index + phrase.text.length);

  let mentions = findMentions(readable, now, tz);
  let reminder: Mention | null = null;
  if (!phrase && mentions.length > 1) {
    const lead = mentions
      .map((m) => ({ m, start: remindLeadBefore(readable, m.index) }))
      .find((x) => x.start !== null);
    if (lead && lead.start !== null) {
      const others = mentions.filter((m) => m !== lead.m);
      // "remind me friday to call mom at 5pm" is one moment in two pieces.
      const split =
        lead.m.day !== null && !lead.m.time && others.every((m) => m.day === null && !m.instant);
      if (!split) {
        reminder = lead.m;
        mentions = others;
        drop(lead.start, lead.m.index + lead.m.text.length);
      }
    }
  }

  const repeat = detectRecurrence(readable);
  const recurrence = repeat?.recurrence ?? null;
  const chosen = combine(mentions, readable);
  const base = {
    recurrence,
    matched_text: chosen.length === 0 ? null : chosen.map((m) => m.text.trim()).join(" "),
    task_text: task,
    keep: masked.phrases,
  };
  const halves = {
    hint: meridiem,
    usual: halfFor(
      task,
      mentions.some((m) => m.day !== null),
    ),
    repeats: recurrence !== null,
  };
  let when = chosen.length > 0 ? resolve(chosen, now, tz, halves) : null;
  if (when && reminder?.day && chosen.every((m) => m.day === null && m.instant === null)) {
    // "remind me tomorrow at 7am to turn it in at 9am": 9 is tomorrow too.
    const early = resolve([reminder], now, tz, halves);
    const on = (day: Day) =>
      resolve([...chosen, { ...reminder, day, time: null, part: null }], now, tz, halves);
    const same = on(reminder.day);
    when = same && early && same.at <= early.at ? on(addDays(reminder.day, 1)) : same;
  }
  if (!when && recurrence) when = firstOf(partOf(repeat?.matched_text ?? ""), now, tz);
  if (when && recurrence) when = { ...when, at: alignToRule(when.at, recurrence, now, tz) };
  if (!when && reminder) when = resolve([reminder], now, tz, halves);
  if (!when) return { ...base, ...NOTHING };

  let remind: number | null = null;
  if (phrase?.kind === "offset") remind = phrase.minutes;
  else if (phrase) {
    const eve = addDays(zonedWallClock(when.at, tz), -1);
    const at = zonedTimeToUtc({ ...eve, hour: PART_HOURS[phrase.part], minute: 0, second: 0 }, tz);
    remind = minutesBetween(at, when.at);
  } else if (reminder) {
    const alone = reminder.day === null && reminder.instant === null;
    const at =
      alone && reminder.time
        ? timeBefore(reminder.time, when.at, !when.exact, tz)
        : (resolve([reminder], now, tz, halves)?.at ?? when.at);
    const nextDay = reminder.day !== null && localDay(at, tz) > localDay(when.at, tz);
    if (at > when.at && (when.exact || nextDay)) {
      // A reminder after the date it mentions ("remind me friday about monday's class").
      when = { at, exact: reminder.time !== null || reminder.instant !== null };
    } else {
      remind = minutesBetween(at, when.at);
    }
  }
  return {
    ...base,
    due: when.at.toISOString(),
    due_confidence: when.exact ? "exact" : "fuzzy",
    remind_before: remind === 0 ? null : remind,
  };
}

const localDay = (at: Date, tz: string) => dayNumber(zonedWallClock(at, tz));

const minutesBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / 60_000);

/** The next time a repeat without a date comes round: today at its hour, else tomorrow. */
function firstOf(part: Part | null, now: Date, tz: string): Resolved {
  const today = zonedWallClock(now, tz);
  const hour = part ? PART_HOURS[part] : DEFAULT_DUE_HOUR;
  const on = (d: Day) =>
    zonedTimeToUtc({ year: d.year, month: d.month, day: d.day, hour, minute: 0, second: 0 }, tz);
  return { at: on(today) > now ? on(today) : on(addDays(today, 1)), exact: false };
}

/** A first date that fits the rule: not a weekend for weekdays, and not already past. */
function alignToRule(at: Date, rule: Recurrence, now: Date, tz: string): Date {
  let next = at;
  if (rule === "weekdays") {
    const weekday = weekdayOf(zonedWallClock(at, tz));
    if (weekday === 0 || weekday === 6) next = stepOccurrence(at, rule, tz);
  }
  for (let guard = 0; next <= now && guard < 5000; guard++) next = stepOccurrence(next, rule, tz);
  return next;
}

/** Just the due date of `readWhen`. */
export function extractDue(text: string, now: Date, tz: string, meridiem?: Meridiem): ExtractedDue {
  const { due, due_confidence, matched_text } = readWhen(text, now, tz, meridiem);
  return { due, due_confidence, matched_text };
}
