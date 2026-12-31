import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import { archivedNotes, daysLeft, daysLeftLabel } from "./archive";

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    raw_text: id,
    title: null,
    domain: null,
    due: null,
    due_confidence: "none",
    status: "done",
    enrichment_status: "done",
    created_at: "2026-12-01T00:00:00.000Z",
    done_at: "2026-12-10T00:00:00.000Z",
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

const NOW = new Date("2026-12-10T12:00:00.000Z");

describe("archive", () => {
  it("lists only done notes, most recently archived first", () => {
    const notes = [
      note("a", { done_at: "2026-12-01T00:00:00.000Z" }),
      note("open", { status: "open", done_at: null }),
      note("b", { done_at: "2026-12-09T00:00:00.000Z" }),
    ];
    expect(archivedNotes(notes).map((n) => n.id)).toEqual(["b", "a"]);
  });

  it("counts whole days left before deletion", () => {
    expect(daysLeft(note("a"), NOW)).toBe(30);
    expect(daysLeft(note("a", { done_at: "2026-11-11T00:00:00.000Z" }), NOW)).toBe(1);
    expect(daysLeft(note("a", { done_at: "2026-10-01T00:00:00.000Z" }), NOW)).toBe(1);
    expect(daysLeftLabel(note("a"), NOW)).toBe("Deleted in 30 days");
    expect(daysLeftLabel(note("a", { done_at: "2026-11-11T00:00:00.000Z" }), NOW)).toBe(
      "Deleted tomorrow",
    );
  });
});
