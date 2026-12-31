// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Note } from "./note";
import {
  deadlineScore,
  nextDueChange,
  rankNotes,
  relevance,
  type RelevanceTerm,
} from "./relevance";

const NOW = new Date("2026-12-16T18:00:00.000Z");
const inHours = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    raw_text: id,
    title: id,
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

const ids = (notes: Note[]) => notes.map((n) => n.id);

describe("deadlineScore", () => {
  it("is highest when overdue and falls as the deadline moves away", () => {
    expect(deadlineScore(-5)).toBe(100);
    expect(deadlineScore(1)).toBeGreaterThan(deadlineScore(24));
    expect(deadlineScore(24)).toBeCloseTo(45);
    expect(deadlineScore(24 * 7)).toBeLessThan(1);
  });
});

describe("rankNotes", () => {
  it("puts overdue first, then the soonest deadline, then undated notes (same urgency)", () => {
    const notes = [
      note("undated"),
      note("week", { due: inHours(24 * 7), due_confidence: "exact" }),
      note("hour", { due: inHours(1), due_confidence: "exact" }),
      note("late", { due: inHours(-2), due_confidence: "exact" }),
    ];
    expect(ids(rankNotes(notes, NOW))).toEqual(["late", "hour", "week", "undated"]);
  });

  it("weighs urgency against the deadline", () => {
    const notes = [
      note("high-undated", { urgency: 3 }),
      note("two-days", { due: inHours(48), due_confidence: "exact" }),
      note("tomorrow", { due: inHours(24), due_confidence: "exact" }),
      note("low-undated", { urgency: 1 }),
    ];
    // Due in a day beats high urgency with no date; high urgency beats due in two days.
    expect(ids(rankNotes(notes, NOW))).toEqual([
      "tomorrow",
      "high-undated",
      "two-days",
      "low-undated",
    ]);
  });

  it("ranks a set time above a fuzzy day at the same instant", () => {
    const at = inHours(5);
    const notes = [
      note("fuzzy", { due: at, due_confidence: "fuzzy" }),
      note("exact", { due: at, due_confidence: "exact" }),
    ];
    expect(ids(rankNotes(notes, NOW))).toEqual(["exact", "fuzzy"]);
  });

  it("leaves out done notes, breaks ties by newest, and honours the limit", () => {
    const notes = [
      note("old", { created_at: "2026-12-01T00:00:00.000Z" }),
      note("new", { created_at: "2026-12-15T00:00:00.000Z" }),
      note("done", { status: "done", done_at: NOW.toISOString(), urgency: 3 }),
    ];
    expect(ids(rankNotes(notes, NOW))).toEqual(["new", "old"]);
    expect(ids(rankNotes(notes, NOW, 1))).toEqual(["new"]);
  });

  it("takes extra terms, so a new factor is one more term", () => {
    const pinned: RelevanceTerm = { name: "pinned", score: (n) => (n.id === "b" ? 1000 : 0) };
    const notes = [note("a", { urgency: 3 }), note("b")];
    expect(ids(rankNotes(notes, NOW, Infinity, [pinned]))).toEqual(["b", "a"]);
    expect(relevance(notes[1] as Note, NOW, [pinned])).toBe(1000);
  });
});

describe("nextDueChange", () => {
  it("is the soonest future due time among open notes", () => {
    const notes = [
      note("past", { due: inHours(-1), due_confidence: "exact" }),
      note("later", { due: inHours(5), due_confidence: "exact" }),
      note("soon", { due: inHours(2), due_confidence: "fuzzy" }),
      note("done", { due: inHours(1), due_confidence: "exact", status: "done" }),
    ];
    expect(nextDueChange(notes, NOW)?.toISOString()).toBe(inHours(2));
    expect(nextDueChange([note("x")], NOW)).toBeNull();
  });

  it("counts when a snooze ends", () => {
    const notes = [
      note("later", { due: inHours(5), due_confidence: "exact" }),
      note("nap", { snoozed_until: inHours(1) }),
    ];
    expect(nextDueChange(notes, NOW)?.toISOString()).toBe(inHours(1));
  });
});

describe("snooze term", () => {
  it("sinks a snoozed note below awake ones until it wakes", () => {
    const notes = [
      note("nap", {
        urgency: 3,
        due: inHours(-1),
        due_confidence: "exact",
        snoozed_until: inHours(1),
      }),
      note("calm"),
    ];
    expect(ids(rankNotes(notes, NOW))).toEqual(["calm", "nap"]);
    expect(ids(rankNotes(notes, new Date(Date.parse(inHours(2)))))).toEqual(["nap", "calm"]);
  });
});
