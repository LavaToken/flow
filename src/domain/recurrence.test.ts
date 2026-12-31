import { describe, expect, it } from "vitest";
import type { Note } from "./note";
import {
  detectRecurrence,
  firstOccurrence,
  nextOccurrence,
  stripRecurrenceFromTitle,
} from "./recurrence";

const LA = "America/Los_Angeles";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n",
    raw_text: "x",
    title: null,
    domain: null,
    due: null,
    due_confidence: "none",
    status: "open",
    enrichment_status: "done",
    created_at: "2026-12-01T00:00:00.000Z",
    done_at: null,
    urgency: null,
    recurrence: "daily",
    snoozed_until: null,
    remind_before: null,
    armed_at: null,
    reminded_at: null,
    recurrence_day: null,
    repeat_of: null,
    edited: 0,
    ...overrides,
  };
}

describe("detectRecurrence", () => {
  it.each([
    ["take out trash every monday", "weekly", "every monday"],
    ["gym every day at 7am", "daily", "every day"],
    ["standup every weekday 9:30am", "weekdays", "every weekday"],
    ["review notes on weekdays", "weekdays", "on weekdays"],
    ["call mom on Sundays", "weekly", "on Sundays"],
    ["pay rent every month", "monthly", "every month"],
    ["renew passport each year", "yearly", "each year"],
    ["water plants weekly", "weekly", "weekly"],
    ["pay rent monthly on the 1st", "monthly", "monthly"],
    ["back up laptop annually.", "yearly", "annually"],
  ])("%s → %s", (text, recurrence, matched_text) => {
    expect(detectRecurrence(text)).toEqual({ recurrence, matched_text });
  });

  it.each([
    "write weekly report",
    "daily journal prompt",
    "run every other day",
    "every 2 weeks call grandma",
    "email Prof Okafor about extension, due fri",
  ])("finds no rule in %j", (text) => {
    expect(detectRecurrence(text)).toBeNull();
  });
});

describe("stripRecurrenceFromTitle", () => {
  it("drops the phrase and leaves the task", () => {
    expect(stripRecurrenceFromTitle("Take out trash every Monday")).toBe("Take out trash");
    expect(stripRecurrenceFromTitle("Water plants weekly")).toBe("Water plants");
    expect(stripRecurrenceFromTitle("Weekly report")).toBe("Weekly report");
    expect(stripRecurrenceFromTitle("Every day")).toBe("Every day");
  });
});

describe("nextOccurrence", () => {
  // Wed Dec 16 2026, 11:00 in Los Angeles.
  const NOW = new Date("2026-12-16T19:00:00.000Z");

  it("is null for a one-off note", () => {
    expect(nextOccurrence(note({ recurrence: null }), NOW, LA)).toBeNull();
  });

  it("steps from the due date, keeping the local time and confidence", () => {
    const due = { due: "2026-12-16T23:30:00.000Z", due_confidence: "exact" as const }; // 3:30 pm
    expect(nextOccurrence(note({ ...due, recurrence: "daily" }), NOW, LA)).toEqual({
      due: "2026-12-17T23:30:00.000Z",
      due_confidence: "exact",
      recurrence_day: null,
    });
    expect(nextOccurrence(note({ ...due, recurrence: "weekly" }), NOW, LA)?.due).toBe(
      "2026-12-23T23:30:00.000Z",
    );
    expect(nextOccurrence(note({ ...due, recurrence: "monthly" }), NOW, LA)?.due).toBe(
      "2027-01-16T23:30:00.000Z",
    );
    expect(nextOccurrence(note({ ...due, recurrence: "yearly" }), NOW, LA)?.due).toBe(
      "2027-12-16T23:30:00.000Z",
    );
  });

  it("skips the weekend for weekdays", () => {
    // Fri Dec 18, 9 am local.
    const friday = { due: "2026-12-18T17:00:00.000Z", due_confidence: "fuzzy" as const };
    expect(nextOccurrence(note({ ...friday, recurrence: "weekdays" }), NOW, LA)?.due).toBe(
      "2026-12-21T17:00:00.000Z",
    );
  });

  it("skips occurrences already past when ticked late", () => {
    const old = { due: "2026-12-01T17:00:00.000Z", due_confidence: "fuzzy" as const };
    expect(nextOccurrence(note({ ...old, recurrence: "daily" }), NOW, LA)?.due).toBe(
      "2026-12-17T17:00:00.000Z",
    );
    expect(nextOccurrence(note({ ...old, recurrence: "weekly" }), NOW, LA)?.due).toBe(
      "2026-12-22T17:00:00.000Z",
    );
  });

  it("keeps the day of the month, clamped to short months", () => {
    const jan31 = { due: "2027-01-31T17:00:00.000Z", due_confidence: "fuzzy" as const };
    const at = new Date("2027-01-31T20:00:00.000Z");
    expect(nextOccurrence(note({ ...jan31, recurrence: "monthly" }), at, LA)?.due).toBe(
      "2027-02-28T17:00:00.000Z",
    );
  });

  it("keeps the wall-clock time across a DST change", () => {
    // Mar 7 2027, 9 am PST; Mar 14 is in PDT.
    const due = { due: "2027-03-07T17:00:00.000Z", due_confidence: "exact" as const };
    const at = new Date("2027-03-07T18:00:00.000Z");
    expect(nextOccurrence(note({ ...due, recurrence: "weekly" }), at, LA)?.due).toBe(
      "2027-03-14T16:00:00.000Z",
    );
  });

  it("starts a series with no due date tomorrow at 9:00, as a day", () => {
    expect(nextOccurrence(note({ recurrence: "daily" }), NOW, LA)).toEqual({
      due: "2026-12-17T17:00:00.000Z",
      due_confidence: "fuzzy",
      recurrence_day: null,
    });
  });

  it("goes back to the 31st after a short month", () => {
    let n = note({
      due: "2027-01-31T17:00:00.000Z",
      due_confidence: "fuzzy",
      recurrence: "monthly",
    });
    const dues: string[] = [];
    for (let i = 0; i < 3; i++) {
      const next = nextOccurrence(n, new Date(n.due ?? ""), LA);
      if (!next) break;
      dues.push(next.due.slice(0, 10));
      n = { ...n, ...next };
    }
    expect(dues).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
  });
});

describe("firstOccurrence", () => {
  it("is the next 9:00, skipping the weekend for weekdays", () => {
    // Fri Dec 18 2026, 11:00, then 08:00, in Los Angeles.
    const late = new Date("2026-12-18T19:00:00.000Z");
    const early = new Date("2026-12-18T16:00:00.000Z");
    expect(firstOccurrence("daily", early, LA).due).toBe("2026-12-18T17:00:00.000Z");
    expect(firstOccurrence("daily", late, LA).due).toBe("2026-12-19T17:00:00.000Z");
    expect(firstOccurrence("weekdays", late, LA).due).toBe("2026-12-21T17:00:00.000Z");
  });
});
