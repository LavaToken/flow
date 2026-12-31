import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import { filterCounts, filterNotes, matchesFilter, matchesQuery, threadSnippet } from "./filters";

const TZ = "America/Los_Angeles";
// Wed Dec 16 2026, 11:00 in Los Angeles.
const NOW = new Date("2026-12-16T19:00:00.000Z");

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

const due = (iso: string, confidence: "exact" | "fuzzy" = "exact") => ({
  due: iso,
  due_confidence: confidence,
});

describe("matchesQuery", () => {
  it("matches every word in the title or the raw text, ignoring case", () => {
    const n = note("a", {
      title: "Email Prof Okafor",
      raw_text: "email prof okafor about extension",
    });
    expect(matchesQuery(n, "")).toBe(true);
    expect(matchesQuery(n, "  okafor  ")).toBe(true);
    expect(matchesQuery(n, "PROF extension")).toBe(true);
    expect(matchesQuery(n, "prof stripe")).toBe(false);
  });

  it("searches the raw text of a note with no title yet", () => {
    expect(matchesQuery(note("a", { title: null, raw_text: "buy milk" }), "milk")).toBe(true);
  });
});

describe("matchesFilter", () => {
  it("finds overdue notes by the due instant", () => {
    expect(matchesFilter(note("a", due("2026-12-16T18:00:00.000Z")), "overdue", NOW, TZ)).toBe(
      true,
    );
    expect(matchesFilter(note("a", due("2026-12-16T20:00:00.000Z")), "overdue", NOW, TZ)).toBe(
      false,
    );
    expect(matchesFilter(note("a"), "overdue", NOW, TZ)).toBe(false);
  });

  it("finds today's notes by the local date, earlier today included", () => {
    // 23:30 local on Dec 16 is Dec 17 in UTC.
    expect(matchesFilter(note("a", due("2026-12-17T07:30:00.000Z")), "today", NOW, TZ)).toBe(true);
    expect(matchesFilter(note("a", due("2026-12-16T17:00:00.000Z")), "today", NOW, TZ)).toBe(true);
    expect(matchesFilter(note("a", due("2026-12-17T17:00:00.000Z")), "today", NOW, TZ)).toBe(false);
  });

  it("this week: overdue, today and the next six days", () => {
    expect(matchesFilter(note("a", due("2026-12-01T17:00:00.000Z")), "week", NOW, TZ)).toBe(true);
    expect(
      matchesFilter(note("a", due("2026-12-22T17:00:00.000Z", "fuzzy")), "week", NOW, TZ),
    ).toBe(true);
    expect(matchesFilter(note("a", due("2026-12-23T17:00:00.000Z")), "week", NOW, TZ)).toBe(false);
  });

  it("high urgency and unsorted", () => {
    expect(matchesFilter(note("a", { urgency: 3 }), "high", NOW, TZ)).toBe(true);
    expect(matchesFilter(note("a", { urgency: 2 }), "high", NOW, TZ)).toBe(false);
    expect(matchesFilter(note("a", { domain: null }), "unsorted", NOW, TZ)).toBe(true);
    expect(matchesFilter(note("a"), "unsorted", NOW, TZ)).toBe(false);
  });
});

describe("filterNotes and filterCounts", () => {
  const notes = [
    note("a", { title: "Lab report", urgency: 3, ...due("2026-12-16T22:00:00.000Z") }),
    note("b", { title: "Lab cleanup" }),
    note("c", { title: "Call mom", domain: null, status: "done" }),
  ];

  it("applies the query and the filter together", () => {
    expect(filterNotes(notes, { query: "lab", filter: null }, NOW, TZ).map((n) => n.id)).toEqual([
      "a",
      "b",
    ]);
    expect(filterNotes(notes, { query: "lab", filter: "high" }, NOW, TZ).map((n) => n.id)).toEqual([
      "a",
    ]);
  });

  it("counts open notes only", () => {
    expect(filterCounts(notes, NOW, TZ)).toEqual({
      overdue: 0,
      today: 1,
      week: 1,
      high: 1,
      unsorted: 0,
    });
  });
});

describe("search over threads", () => {
  it("matches words in a note's thread", () => {
    const notes = [note("a", { title: "Meeting with Sam" }), note("b", { title: "Dentist" })];
    const text = (id: string) => (id === "a" ? "Agenda\nask about budget" : "");
    const hits = filterNotes(notes, { query: "budget", filter: null }, NOW, TZ, text);
    expect(hits.map((n) => n.id)).toEqual(["a"]);
  });

  it("gives the matching thread line only when the title didn't match", () => {
    const sam = note("a", { title: "Meeting with Sam" });
    expect(threadSnippet(sam, "budget", "Agenda\nask about budget")).toBe("ask about budget");
    expect(threadSnippet(sam, "sam", "Agenda\nask Sam")).toBeNull();
    expect(threadSnippet(sam, "", "x")).toBeNull();
  });
});
