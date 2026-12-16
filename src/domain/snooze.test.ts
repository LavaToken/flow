import { describe, expect, it } from "vitest";
import type { Note } from "./note";
import { formatSnooze, isSnoozeOption, snoozedUntil, snoozeUntil } from "./snooze";

const LA = "America/Los_Angeles";
// Wed Dec 16 2026, 11:00 in Los Angeles.
const NOW = new Date("2026-12-16T19:00:00.000Z");

describe("snoozeUntil", () => {
  it("adds 10 minutes or an hour", () => {
    expect(snoozeUntil("10m", NOW, LA).toISOString()).toBe("2026-12-16T19:10:00.000Z");
    expect(snoozeUntil("1h", NOW, LA).toISOString()).toBe("2026-12-16T20:00:00.000Z");
  });

  it("wakes tomorrow at 9:00 in the user's zone, even late at night", () => {
    expect(snoozeUntil("tomorrow", NOW, LA).toISOString()).toBe("2026-12-17T17:00:00.000Z");
    // 11:30 pm on Dec 31 → Jan 1 at 9:00.
    const late = new Date("2027-01-01T07:30:00.000Z");
    expect(snoozeUntil("tomorrow", late, LA).toISOString()).toBe("2027-01-01T17:00:00.000Z");
  });

  it("knows its options", () => {
    expect(isSnoozeOption("1h")).toBe(true);
    expect(isSnoozeOption("forever")).toBe(false);
  });
});

describe("snoozedUntil and formatSnooze", () => {
  const note = (snoozed_until: string | null) => ({ snoozed_until }) as Note;

  it("is the wake time only while it is ahead", () => {
    expect(snoozedUntil(note(null), NOW)).toBeNull();
    expect(snoozedUntil(note("2026-12-16T18:00:00.000Z"), NOW)).toBeNull();
    expect(snoozedUntil(note("2026-12-16T20:00:00.000Z"), NOW)?.toISOString()).toBe(
      "2026-12-16T20:00:00.000Z",
    );
  });

  it("shows a time today, or the weekday too", () => {
    expect(formatSnooze(new Date("2026-12-16T20:00:00.000Z"), NOW, LA, "en-US")).toBe("12:00 PM");
    expect(formatSnooze(new Date("2026-12-17T17:00:00.000Z"), NOW, LA, "en-US")).toBe(
      "Thu 9:00 AM",
    );
  });
});
