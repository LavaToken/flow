// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import { DIGEST_ID, digestFor, nextDigest } from "./digest";

const LA = "America/Los_Angeles";
// Wed Dec 16 2026, 11:00 in Los Angeles.
const NOW = new Date("2026-12-16T19:00:00.000Z");
const ON = { enabled: true, time: "08:00" };

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    raw_text: `raw ${id}`,
    title: `Title ${id}`,
    domain: "school",
    due: null,
    due_confidence: "none",
    status: "open",
    enrichment_status: "done",
    created_at: "2026-12-10T00:00:00.000Z",
    done_at: null,
    urgency: null,
    recurrence: null,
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

const exact = (due: string) => ({ due, due_confidence: "exact" as const });

describe("digestFor", () => {
  // Thu Dec 17, 8:00 local.
  const AT = new Date("2026-12-17T16:00:00.000Z");

  it("counts overdue and due-today notes and names the most relevant", () => {
    const notes = [
      note("late", { title: "Lab report", ...exact("2026-12-17T07:00:00.000Z") }),
      note("noon", { title: "Call Jordan", ...exact("2026-12-17T20:00:00.000Z") }),
      note("eve", { title: "Gym", ...exact("2026-12-18T03:00:00.000Z") }),
      note("fri", { title: "Essay", ...exact("2026-12-18T20:00:00.000Z") }),
      note("x", { title: "Done", status: "done", ...exact("2026-12-17T20:00:00.000Z") }),
    ];
    expect(digestFor(notes, AT, LA)).toEqual({
      title: "Today: 1 overdue, 2 due today",
      body: "Lab report · Call Jordan · Gym",
    });
  });

  it("says how many more there are, and leaves snoozed notes out", () => {
    const notes = ["a", "b", "c", "d"].map((id) => note(id, exact("2026-12-17T20:00:00.000Z")));
    notes.push(
      note("nap", {
        ...exact("2026-12-17T20:00:00.000Z"),
        snoozed_until: "2026-12-17T17:00:00.000Z",
      }),
    );
    expect(digestFor(notes, AT, LA)?.body).toMatch(/, \+1 more$/);
    expect(digestFor(notes, AT, LA)?.title).toBe("Today: 4 due today");
  });

  it("is null with nothing due", () => {
    expect(digestFor([note("a")], AT, LA)).toBeNull();
  });
});

describe("nextDigest", () => {
  it("is tomorrow at the set time when today's has passed", () => {
    const notes = [note("a", exact("2026-12-17T20:00:00.000Z"))];
    expect(nextDigest(notes, ON, NOW, LA)).toMatchObject({
      id: DIGEST_ID,
      at_ms: Date.parse("2026-12-17T16:00:00.000Z"),
      kind: "digest",
    });
  });

  it("skips days with nothing in them", () => {
    const notes = [note("a", exact("2026-12-20T20:00:00.000Z"))];
    expect(nextDigest(notes, ON, NOW, LA)?.at_ms).toBe(Date.parse("2026-12-20T16:00:00.000Z"));
  });

  it("is null when off, with a bad time, or with nothing ahead", () => {
    const notes = [note("a", exact("2026-12-17T20:00:00.000Z"))];
    expect(nextDigest(notes, { ...ON, enabled: false }, NOW, LA)).toBeNull();
    expect(nextDigest(notes, { ...ON, time: "25:00" }, NOW, LA)).toBeNull();
    expect(nextDigest([note("b")], ON, NOW, LA)).toBeNull();
  });
});
