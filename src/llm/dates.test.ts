// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DEFAULT_DUE_HOUR, extractDue, offsetMinutes, readWhen, zonedTimeToUtc } from "./dates";

const LA = "America/Los_Angeles";
// Thursday 2026-12-10, 12:00 in Los Angeles (PST, UTC-8).
const NOW = new Date("2026-12-10T20:00:00Z");

describe("extractDue", () => {
  it.each([
    // [text, due (UTC), confidence, matched]
    ["email Prof Okafor about extension, due fri", "2026-12-11T17:00:00.000Z", "fuzzy", "fri"],
    ["call mom tomorrow at 3pm", "2026-12-11T23:00:00.000Z", "exact", "tomorrow at 3pm"],
    ["dentist dec 20", "2026-12-20T17:00:00.000Z", "fuzzy", "dec 20"],
    ["submit report by monday 5pm", "2026-12-15T01:00:00.000Z", "exact", "monday 5pm"],
    ["stretch in 2 hours", "2026-12-10T22:00:00.000Z", "exact", "in 2 hours"],
  ])("%j", (text, due, confidence, matched) => {
    expect(extractDue(text, NOW, LA)).toEqual({
      due,
      due_confidence: confidence,
      matched_text: matched,
    });
  });

  it("returns none when there is no date", () => {
    expect(extractDue("buy more coffee filters", NOW, LA)).toEqual({
      due: null,
      due_confidence: "none",
      matched_text: null,
    });
  });

  it("puts day-only dates at DEFAULT_DUE_HOUR local time", () => {
    const { due } = extractDue("due fri", NOW, LA);
    expect(new Date(due ?? "").toLocaleString("en-US", { timeZone: LA, hour: "numeric" })).toBe(
      `${DEFAULT_DUE_HOUR} AM`,
    );
  });

  it("never returns a fuzzy time that has already passed today", () => {
    const { due, due_confidence } = extractDue("finish essay today", NOW, LA);
    expect(due_confidence).toBe("fuzzy");
    expect(new Date(due ?? "") > NOW).toBe(true);
  });

  it("puts 'tonight' and evenings at 8 pm, later once that has passed", () => {
    expect(extractDue("call mom tonight", NOW, LA).due).toBe("2026-12-11T04:00:00.000Z");
    expect(extractDue("friday evening drinks", NOW, LA).due).toBe("2026-12-12T04:00:00.000Z");
    expect(extractDue("tomorrow afternoon nap", NOW, LA).due).toBe("2026-12-11T23:00:00.000Z");
    const nine = new Date("2026-12-11T05:00:00Z");
    expect(extractDue("laundry tonight", nine, LA).due).toBe("2026-12-11T06:00:00.000Z");
    const half = new Date("2026-12-11T06:30:00Z");
    expect(extractDue("laundry tonight", half, LA).due).toBe("2026-12-11T07:59:00.000Z");
  });

  it("uses the time zone it is given", () => {
    const ny = extractDue("call at 3pm tomorrow", NOW, "America/New_York");
    expect(ny.due).toBe("2026-12-11T20:00:00.000Z"); // 15:00 EST
    const tokyo = extractDue("call at 3pm tomorrow", NOW, "Asia/Tokyo");
    // NOW is already Dec 11 05:00 in Tokyo, so tomorrow is Dec 12.
    expect(tokyo.due).toBe("2026-12-12T06:00:00.000Z");
  });

  it("handles a due date on the other side of a DST change", () => {
    // NOW is PST (UTC-8); March 20 2027 is PDT (UTC-7).
    expect(extractDue("march 20 9am", NOW, LA).due).toBe("2027-03-20T16:00:00.000Z");
  });

  it("respects an explicit zone in the note", () => {
    expect(extractDue("sync 4pm EST tomorrow", NOW, LA).due).toBe("2026-12-11T21:00:00.000Z");
  });

  it("only looks forward for bare weekdays", () => {
    // NOW is a Thursday; "tue" means next Tuesday, not two days ago.
    expect(extractDue("tue", NOW, LA).due).toBe("2026-12-15T17:00:00.000Z");
  });

  it("is deterministic", () => {
    expect(extractDue("due fri 5pm", NOW, LA)).toEqual(extractDue("due fri 5pm", NOW, LA));
  });

  it("throws on an unknown time zone", () => {
    expect(() => extractDue("fri", NOW, "Mars/Olympus")).toThrow(RangeError);
  });
});

describe("extractDue with a meridiem hint", () => {
  // Saturday 2026-12-12, 19:56 in Los Angeles.
  const EVENING = new Date("2026-12-13T03:56:00Z");
  // Thursday 2026-12-10, 10:00 in Los Angeles.
  const MORNING = new Date("2026-12-10T18:00:00Z");
  const due = (text: string, now: Date, m?: "am" | "pm") => extractDue(text, now, LA, m).due;

  it("guesses the likelier half of the day without a hint, and takes one", () => {
    expect(due("call jordan tomorrow 3:30", EVENING)).toBe("2026-12-13T23:30:00.000Z");
    expect(due("feed cat tomorrow 3:30", EVENING, "am")).toBe("2026-12-13T11:30:00.000Z");
    expect(due("gym at 6", MORNING)).toBe("2026-12-11T02:00:00.000Z");
    expect(due("call jordan tomorrow 3:30", EVENING, "pm")).toBe("2026-12-13T23:30:00.000Z");
  });

  it("uses today when the pm time is still ahead and no date was written", () => {
    expect(due("call at 3:30", MORNING, "pm")).toBe("2026-12-10T23:30:00.000Z");
    expect(due("call at 3:30", EVENING, "pm")).toBe("2026-12-13T23:30:00.000Z");
  });

  it("keeps a written weekday or date", () => {
    // Thursday morning: "friday at 7" must stay on Friday, not today at 7pm.
    expect(due("dinner with taylor friday at 7", MORNING, "pm")).toBe("2026-12-12T03:00:00.000Z");
    expect(due("dinner dec 20 at 7", MORNING, "pm")).toBe("2026-12-21T03:00:00.000Z");
  });

  it("can move noon-ish times to am", () => {
    expect(due("lunch at 12:30", MORNING)).toBe("2026-12-10T20:30:00.000Z");
    expect(due("feed cat 12:30 tomorrow", MORNING, "am")).toBe("2026-12-11T08:30:00.000Z");
  });

  it("never overrides an explicit am/pm or 24-hour time", () => {
    expect(due("call at 3:30am", MORNING, "pm")).toBe(due("call at 3:30am", MORNING));
    expect(due("call at 15:30", MORNING, "am")).toBe("2026-12-10T23:30:00.000Z");
    expect(due("meeting at 09:30", MORNING, "pm")).toBe("2026-12-11T17:30:00.000Z");
    expect(due("lunch at noon", MORNING, "am")).toBe("2026-12-10T20:00:00.000Z");
    expect(due("call friday morning at 8", MORNING, "pm")).toBe("2026-12-11T16:00:00.000Z");
  });

  it("keeps the hint from affecting day-only dates", () => {
    expect(extractDue("due fri", MORNING, LA, "pm")).toEqual(extractDue("due fri", MORNING, LA));
  });
});

/** `readWhen` in Los Angeles as [due, reminder], both in local time. */
function local(
  text: string,
  now = new Date("2026-12-10T18:00:00Z"),
): [string | null, string | null] {
  const { due, remind_before } = readWhen(text, now, LA);
  if (due === null) return [null, null];
  const show = (ms: number) => {
    const d = new Date(ms + offsetMinutes(new Date(ms), LA) * 60_000).toISOString();
    return d.slice(5, 16).replace("T", " ");
  };
  const at = Date.parse(due);
  return [show(at), remind_before === null ? null : show(at - remind_before * 60_000)];
}

// Thursday 2026-12-10, 10:00 in Los Angeles.
describe("readWhen", () => {
  it.each([
    "read chapters 3 to 5",
    "run 3 to 5 miles",
    "buy sun cream",
    "buy 3/4 inch bolts",
    "study for SAT exam",
    "watch Friday Night Lights",
    "clean the 3rd floor",
    "second draft to sam",
    "boil 3 min eggs",
    "study for 2 hours",
    "march for hope",
    "morning run",
    "i may call sam",
  ])("finds no date in %j", (text) => {
    expect(readWhen(text, NOW, LA)).toMatchObject({ due: null, matched_text: null });
  });

  it.each([
    ["read chapters 3 to 5 tomorrow", "12-11 09:00"],
    ["watch Friday Night Lights sunday", "12-13 09:00"],
    ["pay rent on the 1st", "01-01 09:00"],
    ["pay bill 15th", "12-15 09:00"],
    ["reschedule monday meeting to wed 3pm", "12-16 15:00"],
    ["push dentist from tuesday to thursday", "12-17 09:00"],
    ["email prof about friday's class, due monday", "12-14 09:00"],
    ["friday call mom at 5pm", "12-11 17:00"],
    ["send report by eod", "12-10 17:00"],
    ["send report by end of day friday", "12-11 17:00"],
    ["report eow", "12-11 09:00"],
    ["rent eom", "12-31 09:00"],
    ["day after tomorrow dentist", "12-12 09:00"],
    ["for dinner at 6:30 bring wine", "12-10 18:30"],
    ["submit by 5", "12-10 17:00"],
    ["friday night at 12", "12-12 00:00"],
    ["tonight at 2", "12-11 02:00"],
    ["finish essay today", "12-10 17:00"],
  ])("%j is due %s", (text, due) => {
    expect(local(text)).toEqual([due, null]);
  });

  it.each([
    ["take vitamins every day", "daily", "12-11 09:00"],
    ["walk dog every evening", "daily", "12-10 20:00"],
    ["take meds every day at 7am", "daily", "12-11 07:00"],
    ["pay rent on the 31st every month", "monthly", "12-31 09:00"],
    ["call mom on sundays", "weekly", "12-13 09:00"],
    ["trash every thursday at 9am", "weekly", "12-17 09:00"],
  ])("%j repeats %s, first due %s", (text, recurrence, due) => {
    expect(readWhen(text, new Date("2026-12-10T18:00:00Z"), LA).recurrence).toBe(recurrence);
    expect(local(text)[0]).toBe(due);
  });

  it("never starts a weekday note on a weekend", () => {
    const friday = new Date("2026-12-11T19:00:00Z");
    expect(local("on weekdays at 9am take meds", friday)[0]).toBe("12-14 09:00");
    expect(local("standup every weekday", friday)[0]).toBe("12-14 09:00");
  });

  it.each([
    // The two examples the feature was asked for with.
    [
      "remind me 30 minutes in advance next tuesday at 9am to email Sam",
      "12-15 09:00",
      "12-15 08:30",
    ],
    ["turn in homework tomorrow 9am, remind me at 7am", "12-11 09:00", "12-11 07:00"],
    ["meeting friday 3pm, remind me an hour and a half before", "12-11 15:00", "12-11 13:30"],
    ["meeting 3pm with a 15 min reminder", "12-10 15:00", "12-10 14:45"],
    ["notify me 10 min early dentist tomorrow 2pm", "12-11 14:00", "12-11 13:50"],
    ["essay due sunday remind me 2 days before", "12-13 09:00", "12-11 09:00"],
    ["remind me tomorrow to finish the essay due sunday", "12-13 09:00", "12-11 09:00"],
    ["flight dec 20 6am, remind me the night before", "12-20 06:00", "12-19 20:00"],
    ["flight dec 20 6am, remind me at 9pm", "12-20 06:00", "12-19 21:00"],
    ["dinner at 6 friday remind me at 5", "12-11 18:00", "12-11 17:00"],
    ["remind me at 5 to call mom friday", "12-11 09:00", "12-11 17:00"],
    ["remind me in 30 minutes about the 3pm meeting", "12-10 15:00", "12-10 10:30"],
  ])("%j: due %s, reminder %s", (text, due, reminder) => {
    expect(local(text)).toEqual([due, reminder]);
  });

  it.each([
    ["remind me to call mom at 5pm", "12-10 17:00"],
    ["remind me friday to call mom at 5pm", "12-11 17:00"],
    ["remind me in 30 minutes to stretch", "12-10 10:30"],
    ["remind me tomorrow to call mom", "12-11 09:00"],
  ])("%j is a plain due time", (text, due) => {
    expect(local(text)).toEqual([due, null]);
  });

  it("gives the task without the reminder phrase", () => {
    expect(readWhen("turn in homework tomorrow 9am, remind me at 7am", NOW, LA).task_text).toBe(
      "turn in homework tomorrow 9am",
    );
    expect(
      readWhen("remind me 30 minutes in advance next tuesday at 9am to email Sam", NOW, LA)
        .task_text,
    ).toBe("next tuesday at 9am to email Sam");
  });
});

describe("time zone helpers", () => {
  it("offsetMinutes reflects DST", () => {
    expect(offsetMinutes(new Date("2026-01-15T12:00:00Z"), LA)).toBe(-480);
    expect(offsetMinutes(new Date("2026-07-15T12:00:00Z"), LA)).toBe(-420);
    expect(offsetMinutes(new Date("2026-07-15T12:00:00Z"), "Asia/Kolkata")).toBe(330);
  });

  it("zonedTimeToUtc round-trips wall-clock times", () => {
    const wall = { year: 2026, month: 7, day: 4, hour: 9, minute: 30, second: 0 };
    expect(zonedTimeToUtc(wall, LA).toISOString()).toBe("2026-07-04T16:30:00.000Z");
  });
});
