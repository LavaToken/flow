// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { Note } from "../domain/note";
import { createSyncReminders, remindersFor, type Reminder } from "./schedule";

const NOW = new Date("2026-12-14T04:00:00.000Z");
const TZ = "America/Los_Angeles";

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    raw_text: `raw ${id}`,
    title: `Title ${id}`,
    domain: "school",
    due: "2026-12-14T23:30:00.000Z",
    due_confidence: "exact",
    status: "open",
    enrichment_status: "done",
    created_at: "2026-12-14T00:00:00.000Z",
    done_at: null,
    urgency: null,
    recurrence: null,
    snoozed_until: null,
    ...overrides,
  };
}

describe("remindersFor", () => {
  it("creates one reminder per open, enriched note with a future exact due time", () => {
    expect(remindersFor([note("a", { title: "Advisor call" })], NOW, TZ, "en-US")).toEqual([
      {
        id: "a",
        at_ms: Date.parse("2026-12-14T23:30:00.000Z"),
        title: "Advisor call",
        body: "Due 3:30 PM",
        kind: "reminder",
      },
    ]);
  });

  it.each([
    ["done notes", { status: "done" }],
    ["un-enriched notes", { enrichment_status: "pending" }],
    ["notes with due_confidence none", { due_confidence: "none" }],
    ["no due date", { due: null, due_confidence: "none" }],
    ["past due times", { due: "2026-12-14T03:59:00.000Z" }],
    ["due exactly now", { due: NOW.toISOString() }],
  ] as [string, Partial<Note>][])("skips %s", (_, overrides) => {
    expect(remindersFor([note("a", overrides)], NOW, TZ)).toEqual([]);
  });

  it("fires fuzzy dues at their stored instant, showing the day", () => {
    const [r] = remindersFor(
      [note("a", { due: "2026-12-18T17:00:00.000Z", due_confidence: "fuzzy" })],
      NOW,
      TZ,
      "en-US",
    );
    expect(r).toMatchObject({
      at_ms: Date.parse("2026-12-18T17:00:00.000Z"),
      body: "Due Fri, Dec 18",
    });
  });

  it("fires a snoozed note when the snooze ends, with or without a due date", () => {
    const snoozed_until = "2026-12-14T05:00:00.000Z";
    expect(remindersFor([note("a", { snoozed_until })], NOW, TZ, "en-US")).toEqual([
      {
        id: "a",
        at_ms: Date.parse(snoozed_until),
        title: "Title a",
        body: "Snoozed · due 3:30 PM",
        kind: "reminder",
      },
    ]);
    const [undated] = remindersFor(
      [
        note("b", {
          due: null,
          due_confidence: "none",
          enrichment_status: "pending",
          snoozed_until,
        }),
      ],
      NOW,
      TZ,
    );
    expect(undated).toMatchObject({ at_ms: Date.parse(snoozed_until), body: "Snoozed reminder" });
  });

  it("goes back to the due time once a snooze has passed", () => {
    const [r] = remindersFor([note("a", { snoozed_until: "2026-12-14T03:00:00.000Z" })], NOW, TZ);
    expect(r?.at_ms).toBe(Date.parse("2026-12-14T23:30:00.000Z"));
  });

  it("shows the first lines of the note's thread under the due time", () => {
    const threads = new Map([["a", "# Agenda\n- budget\n- hiring\n- [x] room\n- deck\n- more"]]);
    const [reminder] = remindersFor([note("a")], NOW, TZ, "en-US", threads);
    expect(reminder?.body).toBe("Due 3:30 PM\n• budget\n• hiring\n• deck");
  });

  it("falls back to the raw text when there is no title", () => {
    const [r] = remindersFor([note("a", { title: null, raw_text: "call mom 3pm" })], NOW, TZ);
    expect(r?.title).toBe("call mom 3pm");
  });
});

describe("createSyncReminders", () => {
  it("sends the full reminder list to the scheduler", async () => {
    const setSchedule = vi.fn<(reminders: Reminder[]) => Promise<void>>(async () => {});
    const sync = createSyncReminders({
      listNotes: async () => [note("a"), note("b", { status: "done" })],
      setSchedule,
      now: () => NOW,
      timeZone: () => TZ,
    });
    await sync();
    expect(setSchedule.mock.calls[0]?.[0].map((r) => r.id)).toEqual(["a"]);
  });

  it("adds the next daily digest when it is on", async () => {
    const setSchedule = vi.fn<(reminders: Reminder[]) => Promise<void>>(async () => {});
    const sync = createSyncReminders({
      listNotes: async () => [note("a")],
      setSchedule,
      digest: async () => ({ enabled: true, time: "08:00" }),
      now: () => NOW,
      timeZone: () => TZ,
    });
    await sync();
    expect(setSchedule.mock.calls[0]?.[0].map((r) => [r.id, r.kind])).toEqual([
      ["a", "reminder"],
      ["flow-digest", "digest"],
    ]);
  });

  it("runs syncs one at a time, in order", async () => {
    const seen: string[][] = [];
    const lists = [[note("a")], []];
    const sync = createSyncReminders({
      listNotes: async () => lists.shift() ?? [],
      setSchedule: async (reminders) => {
        await new Promise((r) => setTimeout(r, 5));
        seen.push(reminders.map((r) => r.id));
      },
      now: () => NOW,
      timeZone: () => TZ,
    });
    const first = sync();
    const second = sync();
    await Promise.all([first, second]);
    expect(seen).toEqual([["a"], []]);
  });

  it("logs and resolves when the scheduler fails", async () => {
    const log = vi.fn();
    const sync = createSyncReminders({
      listNotes: async () => [note("a")],
      setSchedule: () => Promise.reject(new Error("no ipc")),
      now: () => NOW,
      log,
    });
    await expect(sync()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("could not update reminders: no ipc");
  });
});
