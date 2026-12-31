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
    remind_before: null,
    armed_at: null,
    reminded_at: null,
    recurrence_day: null,
    repeat_of: null,
    edited: 0,
    ...overrides,
  };
}

describe("remindersFor", () => {
  it("doesn't wait for enrichment", () => {
    for (const enrichment_status of ["pending", "failed"] as const) {
      expect(remindersFor([note("a", { enrichment_status })], NOW, TZ)).toHaveLength(1);
    }
  });

  it("sends an early reminder that names the due time", () => {
    const [soon] = remindersFor([note("a", { remind_before: 30 })], NOW, TZ, "en-US");
    expect(soon).toMatchObject({
      at_ms: Date.parse("2026-12-14T23:00:00.000Z"),
      body: "Due 3:30 PM, in 30 min",
    });
    const [eve] = remindersFor(
      [note("a", { due: "2026-12-16T23:30:00.000Z", remind_before: 1440 })],
      NOW,
      TZ,
      "en-US",
    );
    expect(eve?.body).toBe("Due Wed 3:30 PM");
  });

  it("still sends one missed while the Mac slept", () => {
    const missed = note("a", { due: "2026-12-14T03:00:00.000Z" });
    expect(remindersFor([missed], NOW, TZ, "en-US")).toMatchObject([
      { at_ms: Date.parse("2026-12-14T03:00:00.000Z"), body: "Was due 7:00 PM" },
    ]);
  });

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
    ["notes with due_confidence none", { due_confidence: "none" }],
    ["no due date", { due: null, due_confidence: "none" }],
    ["times over for more than a day", { due: "2026-12-13T03:59:00.000Z" }],
    ["ones already sent", { due: NOW.toISOString(), reminded_at: NOW.toISOString() }],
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
        body: "Snoozed · due Mon 3:30 PM",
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

  it("goes back to the due time once a snooze has gone off", () => {
    const [r] = remindersFor(
      [
        note("a", {
          snoozed_until: "2026-12-14T03:00:00.000Z",
          reminded_at: "2026-12-14T03:00:00.100Z",
        }),
      ],
      NOW,
      TZ,
    );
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

  it("keeps a digest missed during sleep until it goes out, the same day", async () => {
    const setSchedule = vi.fn<(reminders: Reminder[]) => Promise<void>>(async () => {});
    // Dec 13, 20:00 local: the next digest is Dec 14, 8:00.
    let now = NOW;
    const sync = createSyncReminders({
      listNotes: async () => [note("a")],
      setSchedule,
      digest: async () => ({ enabled: true, time: "08:00" }),
      now: () => now,
      timeZone: () => TZ,
    });
    const digestAt = () =>
      new Date(
        setSchedule.mock.lastCall?.[0].find((r) => r.kind === "digest")?.at_ms ?? 0,
      ).toISOString();
    await sync();
    now = new Date("2026-12-14T17:30:00.000Z"); // 9:30 local
    await sync();
    expect(digestAt()).toBe("2026-12-14T16:00:00.000Z");
    sync.fired("flow-digest");
    await sync();
    expect(digestAt()).toBe("2026-12-15T16:00:00.000Z");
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
