// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import { dueLabel, formatDue, groupNotes, noteLabel } from "./groups";

let seq = 0;
function note(overrides: Partial<Note> = {}): Note {
  seq++;
  return {
    id: `n${seq}`,
    raw_text: `raw ${seq}`,
    title: `Title ${seq}`,
    domain: "personal",
    due: null,
    due_confidence: "none",
    status: "open",
    enrichment_status: "done",
    created_at: `2026-12-${String(10 + seq).padStart(2, "0")}T00:00:00.000Z`,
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

describe("groupNotes", () => {
  it("puts un-enriched notes first, then domains in order, skipping empty groups", () => {
    const notes = [
      note({ domain: "other" }),
      note({ domain: null, title: null, enrichment_status: "pending" }),
      note({ domain: "school" }),
      note({ domain: null, title: null, enrichment_status: "failed" }),
    ];
    expect(groupNotes(notes).map((g) => [g.key, g.notes.length])).toEqual([
      ["unsorted", 2],
      ["school", 1],
      ["other", 1],
    ]);
  });

  it("orders open notes by due date then newest, a note just ticked keeping its place", () => {
    const later = note({ due: "2026-12-20T17:00:00.000Z", due_confidence: "fuzzy" });
    const sooner = note({ due: "2026-12-15T17:00:00.000Z", due_confidence: "fuzzy" });
    const oldNoDue = note();
    const newNoDue = note();
    const done = note({ status: "done", due: "2026-12-18T00:00:00.000Z", due_confidence: "exact" });
    const [group] = groupNotes([done, oldNoDue, later, newNoDue, sooner]);
    expect(group?.notes).toEqual([sooner, done, later, newNoDue, oldNoDue]);
  });

  it("files a note under the domain the user picked, even before enrichment", () => {
    const picked = note({ domain: "career", title: null, enrichment_status: "pending" });
    expect(groupNotes([picked]).map((g) => g.key)).toEqual(["career"]);
  });

  it("returns no groups for no notes", () => {
    expect(groupNotes([])).toEqual([]);
  });
});

describe("noteLabel", () => {
  it("shows the title once enriched and the raw text before", () => {
    expect(noteLabel(note({ title: "Call mom", raw_text: "call mom tmrw" }))).toBe("Call mom");
    expect(
      noteLabel(note({ title: null, domain: null, enrichment_status: "failed", raw_text: "asdf" })),
    ).toBe("asdf");
  });
});

describe("formatDue", () => {
  const tz = "America/Los_Angeles";
  it("shows the day for fuzzy dates and day plus time for exact ones", () => {
    expect(
      formatDue(note({ due: "2026-12-18T17:00:00.000Z", due_confidence: "fuzzy" }), tz, "en-US"),
    ).toBe("Fri, Dec 18");
    expect(
      formatDue(note({ due: "2026-12-14T23:30:00.000Z", due_confidence: "exact" }), tz, "en-US"),
    ).toBe("Mon, Dec 14, 3:30 PM");
  });

  it("returns null without a due date", () => {
    expect(formatDue(note(), tz, "en-US")).toBeNull();
  });
});

describe("dueLabel", () => {
  const LA = "America/Los_Angeles";
  // Wed Dec 16 2026, 11:00 in Los Angeles (after the 9:00 a dateless day is stored at).
  const NOW = new Date("2026-12-16T19:00:00.000Z");
  const label = (due: string, due_confidence: "exact" | "fuzzy") =>
    dueLabel(note({ due, due_confidence }), NOW, LA, "en-US");

  it("calls a day without a time due today, all day", () => {
    expect(label("2026-12-16T17:00:00.000Z", "fuzzy")).toEqual({ text: "Today", state: "today" });
  });

  it("shows today's set time, and overdue once it passed", () => {
    expect(label("2026-12-16T23:30:00.000Z", "exact")).toEqual({
      text: "Today · 3:30 PM",
      state: "today",
    });
    expect(label("2026-12-16T18:00:00.000Z", "exact")).toEqual({
      text: "Overdue · Wed, Dec 16, 10:00 AM",
      state: "overdue",
    });
  });

  it("is overdue from the next day, and plain for later dates", () => {
    expect(label("2026-12-15T17:00:00.000Z", "fuzzy")).toEqual({
      text: "Overdue · Tue, Dec 15",
      state: "overdue",
    });
    expect(label("2026-12-18T17:00:00.000Z", "fuzzy")).toEqual({
      text: "Fri, Dec 18",
      state: null,
    });
    expect(dueLabel(note(), NOW, LA)).toBeNull();
  });
});
