import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import { appendBullet, matchThreadTarget, parseThreadCapture } from "./capture";

function note(id: string, title: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    raw_text: title.toLowerCase(),
    title,
    domain: "career",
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

describe("parseThreadCapture", () => {
  it("reads 'for <reminder>: <line>'", () => {
    expect(parseThreadCapture("for Sam meeting: ask about budget")).toEqual({
      target: "Sam meeting",
      text: "ask about budget",
    });
    expect(parseThreadCapture("re the dentist: bring insurance card")).toEqual({
      target: "dentist",
      text: "bring insurance card",
    });
  });

  it("doesn't take the colon in a time or a link for the separator", () => {
    expect(parseThreadCapture("for dinner at 6:30 bring wine")).toBeNull();
    expect(parseThreadCapture("for class read https://example.com/a")).toBeNull();
    expect(parseThreadCapture("for the 6:30 dinner: bring wine")).toEqual({
      target: "6:30 dinner",
      text: "bring wine",
    });
  });

  it("ignores ordinary notes", () => {
    expect(parseThreadCapture("call mom at 3:30")).toBeNull();
    expect(parseThreadCapture("formatting: fix lint")).toBeNull();
    expect(parseThreadCapture("for Sam meeting:")).toBeNull();
  });
});

describe("matchThreadTarget", () => {
  const notes = [
    note("a", "Meeting with Sam Tuesday 3pm"),
    note("b", "Meeting with Priya"),
    note("c", "Sam's birthday gift", { status: "done" }),
  ];

  it("finds the one open reminder with every word", () => {
    expect(matchThreadTarget(notes, "Sam meeting")?.id).toBe("a");
    expect(matchThreadTarget(notes, "the Priya mtg")).toBeNull();
    expect(matchThreadTarget(notes, "priya meet")?.id).toBe("b");
  });

  it("refuses when several match, so nothing is misfiled", () => {
    expect(matchThreadTarget(notes, "meeting")).toBeNull();
  });

  it("skips done notes", () => {
    expect(matchThreadTarget(notes, "birthday")).toBeNull();
  });
});

describe("appendBullet", () => {
  it("fills the template's empty bullet under Questions for a question", () => {
    const body = "# Agenda\n-\n# Questions\n-\n# Notes\n-";
    expect(appendBullet(body, "ask about budget")).toBe(
      "# Agenda\n-\n# Questions\n- ask about budget\n# Notes\n-",
    );
    expect(appendBullet(body, "what's the timeline?")).toContain(
      "# Questions\n- what's the timeline?",
    );
  });

  it("adds anything else at the end", () => {
    expect(appendBullet("# Agenda\n- budget\n# Notes\n-", "bring laptop")).toBe(
      "# Agenda\n- budget\n# Notes\n- bring laptop",
    );
    expect(appendBullet("- one", "two")).toBe("- one\n- two");
    expect(appendBullet("", "first")).toBe("- first");
  });
});
