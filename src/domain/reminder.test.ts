import { describe, expect, it } from "vitest";
import { BLANK_NOTE, type Note } from "./note";
import { describeRemindBefore, nextReminder } from "./reminder";

const DUE = "2026-12-14T17:00:00.000Z";
const at = (iso: string) => new Date(iso);

function note(overrides: Partial<Note> = {}): Note {
  return {
    ...BLANK_NOTE,
    id: "n",
    raw_text: "x",
    due: DUE,
    due_confidence: "exact",
    created_at: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}
const next = (n: Note, now: string) => nextReminder(n, at(now))?.at.toISOString() ?? null;

describe("nextReminder", () => {
  it("is the due time, or remind_before minutes ahead of it", () => {
    expect(next(note(), "2026-12-14T10:00:00.000Z")).toBe(DUE);
    expect(next(note({ remind_before: 120 }), "2026-12-14T10:00:00.000Z")).toBe(
      "2026-12-14T15:00:00.000Z",
    );
  });

  it("needs no enrichment", () => {
    for (const enrichment_status of ["pending", "failed"] as const) {
      expect(next(note({ enrichment_status }), "2026-12-14T10:00:00.000Z")).toBe(DUE);
    }
  });

  it("still sends one missed within a day, once", () => {
    expect(next(note(), "2026-12-14T19:00:00.000Z")).toBe(DUE);
    expect(
      next(note({ reminded_at: "2026-12-14T19:00:01.000Z" }), "2026-12-14T19:00:02.000Z"),
    ).toBeNull();
    expect(next(note(), "2026-12-15T18:00:00.000Z")).toBeNull();
  });

  it("never sends one that was over when it was set", () => {
    expect(
      next(note({ armed_at: "2026-12-14T18:00:00.000Z" }), "2026-12-14T18:00:01.000Z"),
    ).toBeNull();
    // An hour ahead, picked 30 minutes ahead: the due time instead.
    const late = note({ remind_before: 60, armed_at: "2026-12-14T16:30:00.000Z" });
    expect(next(late, "2026-12-14T16:30:01.000Z")).toBe(DUE);
  });

  it("goes out once, not at the due time as well, when it is early", () => {
    const sent = note({ remind_before: 30, reminded_at: "2026-12-14T16:30:00.400Z" });
    expect(next(sent, "2026-12-14T16:31:00.000Z")).toBeNull();
  });

  it("waits for a snooze, and sends it late if it was missed", () => {
    const snoozed = note({
      reminded_at: "2026-12-14T17:00:00.100Z",
      snoozed_until: "2026-12-14T18:00:00.000Z",
    });
    expect(next(snoozed, "2026-12-14T17:01:00.000Z")).toBe("2026-12-14T18:00:00.000Z");
    expect(next(snoozed, "2026-12-14T18:20:00.000Z")).toBe("2026-12-14T18:00:00.000Z");
    const done = { ...snoozed, reminded_at: "2026-12-14T18:20:00.100Z" };
    expect(next(done, "2026-12-14T18:21:00.000Z")).toBeNull();
  });

  it("is null for done and undated notes", () => {
    expect(next(note({ status: "done" }), "2026-12-14T10:00:00.000Z")).toBeNull();
    expect(
      next(note({ due: null, due_confidence: "none" }), "2026-12-14T10:00:00.000Z"),
    ).toBeNull();
  });
});

describe("describeRemindBefore", () => {
  it.each([
    [10, "10 min before"],
    [60, "1 hour before"],
    [90, "1 h 30 min before"],
    [1440, "1 day before"],
    [660, "11 hours before"],
    [-480, "8 hours after"],
  ])("%i is %j", (minutes, text) => {
    expect(describeRemindBefore(minutes)).toBe(text);
  });
});
