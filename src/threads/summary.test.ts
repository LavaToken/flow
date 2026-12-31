import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import type { Thread } from "../domain/thread";
import { block } from "./blocks";
import { isChecked, reconcileLinks, wantsReminder } from "./links";
import {
  checkCounts,
  linkParents,
  previewLines,
  shouldPromptNotes,
  threadsByNote,
} from "./summary";
import { isEvent, templateFor, templateKind } from "./templates";

const NOW = new Date("2026-12-18T22:00:00.000Z");
const TZ = "America/Los_Angeles";

function note(title: string, overrides: Partial<Note> = {}): Note {
  return {
    id: "n",
    raw_text: title,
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

function thread(body: string, overrides: Partial<Thread> = {}): Thread {
  return {
    note_id: "n",
    body,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    prompted_at: null,
    ...overrides,
  };
}

describe("templates", () => {
  it("picks a template from the reminder's words", () => {
    expect(templateKind(note("Meeting with Sam Tuesday 3pm"))).toBe("meeting");
    expect(templateKind(note("1:1 with Priya"))).toBe("meeting");
    expect(templateKind(note("Google interview friday"))).toBe("interview");
    expect(templateKind(note("bio midterm next week"))).toBe("study");
    expect(templateKind(note("pack for Tokyo trip"))).toBe("trip");
    expect(templateKind(note("buy milk"))).toBe("plain");
    expect(templateFor(note("Meeting with Sam"))).toBe("# Agenda\n-\n# Questions\n-\n# Notes\n-");
    expect(isEvent(note("call with recruiter"))).toBe(true);
    expect(isEvent(note("buy milk"))).toBe(false);
  });
});

describe("previews and counts", () => {
  it("previews the first lines with text, skipping headings and ticked boxes", () => {
    const body = "# Agenda\n-\n- budget\n- [x] booked room\n- [ ] send deck\n- hiring\n- more";
    expect(previewLines(body)).toEqual(["budget", "send deck", "hiring"]);
  });

  it("counts open checkboxes", () => {
    expect(checkCounts("- [ ] a\n- [x] b\n- [ ] \n- c")).toEqual({ open: 1, total: 2 });
  });

  it("keeps only threads with content, and maps linked reminders to their thread", () => {
    const threads = [
      thread("# Agenda\n-", { note_id: "empty" }),
      thread("- [ ] deck fri <!-- flow:child -->", { note_id: "parent" }),
    ];
    expect([...threadsByNote(threads).keys()]).toEqual(["parent"]);
    expect(linkParents(threads).get("child")).toBe("parent");
  });
});

describe("shouldPromptNotes", () => {
  const meeting = note("Meeting with Sam", {
    due: "2026-12-18T21:00:00.000Z",
    due_confidence: "exact",
  });

  it("asks after a meeting's time has passed", () => {
    expect(shouldPromptNotes(meeting, undefined, NOW)).toBe(true);
  });

  it("asks once", () => {
    expect(shouldPromptNotes(meeting, thread("", { prompted_at: NOW.toISOString() }), NOW)).toBe(
      false,
    );
  });

  it("waits for the time, and stops after two days", () => {
    expect(shouldPromptNotes(meeting, undefined, new Date("2026-12-18T20:00:00Z"))).toBe(false);
    expect(shouldPromptNotes(meeting, undefined, new Date("2026-12-21T00:00:00Z"))).toBe(false);
  });

  it("skips day-only reminders and non-events without a thread", () => {
    expect(shouldPromptNotes({ ...meeting, due_confidence: "fuzzy" }, undefined, NOW)).toBe(false);
    const errand = { ...meeting, title: "buy milk", raw_text: "buy milk" };
    expect(shouldPromptNotes(errand, undefined, NOW)).toBe(false);
    expect(shouldPromptNotes(errand, thread("- get oat milk"), NOW)).toBe(true);
  });
});

describe("links", () => {
  it("wants a reminder for an unlinked open checkbox with a date", () => {
    expect(wantsReminder(block("check", "send deck Friday"), NOW, TZ)).toBe(true);
    expect(wantsReminder(block("check", "bring laptop"), NOW, TZ)).toBe(false);
    expect(wantsReminder(block("check", "deck fri", { link: "x" }), NOW, TZ)).toBe(false);
    expect(wantsReminder(block("check", "deck fri", { checked: true }), NOW, TZ)).toBe(false);
    expect(wantsReminder(block("bullet", "deck fri"), NOW, TZ)).toBe(false);
  });

  it("follows the linked reminder's status, falling back to the stored one", () => {
    const linked = block("check", "deck", { link: "r", checked: false });
    expect(isChecked(linked, () => "done")).toBe(true);
    expect(isChecked(linked, () => null)).toBe(false);
    expect(reconcileLinks([linked], () => "done")[0]?.checked).toBe(true);
  });
});
