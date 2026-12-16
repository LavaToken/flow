import { describe, expect, it } from "vitest";
import { dueState } from "./due";
import type { Note } from "./note";

const LA = "America/Los_Angeles";
// Wed Dec 16 2026, 11:00 in Los Angeles.
const NOW = new Date("2026-12-16T19:00:00.000Z");
const note = (due: string | null, due_confidence: Note["due_confidence"]) =>
  ({ due, due_confidence }) as Note;

describe("dueState", () => {
  it("keeps a day without a time as today all day, even after 9:00", () => {
    expect(dueState(note("2026-12-16T17:00:00.000Z", "fuzzy"), NOW, LA)).toBe("today");
    // 11:30 pm the same day.
    expect(
      dueState(note("2026-12-16T17:00:00.000Z", "fuzzy"), new Date("2026-12-17T07:30:00.000Z"), LA),
    ).toBe("today");
  });

  it("makes a set time overdue once it passes, and today until then", () => {
    expect(dueState(note("2026-12-16T18:00:00.000Z", "exact"), NOW, LA)).toBe("overdue");
    expect(dueState(note("2026-12-16T23:00:00.000Z", "exact"), NOW, LA)).toBe("today");
  });

  it("makes an earlier day overdue and a later one nothing", () => {
    expect(dueState(note("2026-12-15T17:00:00.000Z", "fuzzy"), NOW, LA)).toBe("overdue");
    expect(dueState(note("2026-12-17T17:00:00.000Z", "fuzzy"), NOW, LA)).toBeNull();
    expect(dueState(note(null, "none"), NOW, LA)).toBeNull();
  });
});
