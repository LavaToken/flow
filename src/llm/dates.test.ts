// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DEFAULT_DUE_HOUR, extractDue, offsetMinutes, zonedTimeToUtc } from "./dates";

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

  it("resolves 'tonight' to chrono's evening time", () => {
    expect(extractDue("tonight", NOW, LA).due).toBe("2026-12-11T06:00:00.000Z"); // 22:00 PST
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

  it("moves an am/pm-less time to pm on the date chrono chose", () => {
    expect(due("call jordan tomorrow 3:30", EVENING)).toBe("2026-12-13T11:30:00.000Z");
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
  });

  it("keeps the hint from affecting day-only dates", () => {
    expect(extractDue("due fri", MORNING, LA, "pm")).toEqual(extractDue("due fri", MORNING, LA));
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
