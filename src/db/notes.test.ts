// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { applyMigrations, createTestDriver } from "../test/sqliteDriver";
import { BLANK_NOTE, EDITED, type Note } from "../domain/note";
import type { ParsedNote } from "../domain/parser";
import { createNotesRepository, EmptyNoteError, type NotesRepository } from "./notes";

let raw: Database.Database;
let notes: NotesRepository;

beforeEach(() => {
  const test = createTestDriver();
  raw = test.raw;
  notes = createNotesRepository(test.driver);
});

const count = () => (raw.prepare("SELECT COUNT(*) AS n FROM notes").get() as { n: number }).n;

describe("migrations", () => {
  it("creates the notes table with every data-model column", () => {
    const columns = (raw.prepare("PRAGMA table_info(notes)").all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns).toEqual([
      "id",
      "raw_text",
      "title",
      "domain",
      "due",
      "due_confidence",
      "status",
      "enrichment_status",
      "created_at",
      "done_at",
      "urgency",
      "recurrence",
      "snoozed_until",
      "remind_before",
      "armed_at",
      "reminded_at",
      "recurrence_day",
      "repeat_of",
      "edited",
    ]);
  });

  it("skips migrations already applied", () => {
    expect(() => applyMigrations(raw)).not.toThrow();
  });

  it("starts the 30 days now for notes already done before done_at existed", () => {
    const old = new Database(":memory:");
    applyMigrations(old, 1);
    old
      .prepare(
        `INSERT INTO notes (id, raw_text, status, created_at)
         VALUES ('a', 'x', 'done', '2026-01-01T00:00:00Z'), ('b', 'y', 'open', '2026-01-01T00:00:00Z')`,
      )
      .run();
    const before = Date.now();
    applyMigrations(old);
    const rows = old.prepare("SELECT id, done_at FROM notes ORDER BY id").all() as {
      id: string;
      done_at: string | null;
    }[];
    expect(rows[1]?.done_at).toBeNull();
    expect(Date.parse(rows[0]?.done_at ?? "")).toBeGreaterThanOrEqual(before - 1000);
  });
});

describe("notes.create", () => {
  it("saves raw text as an open, pending, un-enriched note", async () => {
    const now = new Date("2026-12-11T17:30:00.000Z");
    const note = await notes.create("email Prof Okafor about extension, due fri", {
      id: "n1",
      now,
    });

    expect(note).toEqual({
      ...BLANK_NOTE,
      id: "n1",
      raw_text: "email Prof Okafor about extension, due fri",
      created_at: "2026-12-11T17:30:00.000Z",
    });
    expect(await notes.get("n1")).toEqual(note);
  });

  it("trims surrounding whitespace but keeps inner text exactly", async () => {
    const note = await notes.create("  buy milk\n  and eggs  \n");
    expect(note.raw_text).toBe("buy milk\n  and eggs");
    expect((await notes.get(note.id))?.raw_text).toBe("buy milk\n  and eggs");
  });

  it.each(["", "   ", "\n\t "])("rejects empty input %j and stores nothing", async (text) => {
    await expect(notes.create(text)).rejects.toBeInstanceOf(EmptyNoteError);
    expect(count()).toBe(0);
  });

  it("stores quotes, SQL, emoji and non-Latin text verbatim", async () => {
    const text = `it's "fine"'); DROP TABLE notes; -- 🚀 截止日期 ñ`;
    const note = await notes.create(text);
    expect((await notes.get(note.id))?.raw_text).toBe(text);
    expect(count()).toBe(1);
  });

  it("stores long notes without truncation", async () => {
    const text = "x".repeat(100_000);
    const note = await notes.create(text);
    expect((await notes.get(note.id))?.raw_text).toHaveLength(100_000);
  });

  it("gives every note a unique id by default", async () => {
    const created = await Promise.all(["a", "b", "c"].map((t) => notes.create(t)));
    expect(new Set(created.map((n) => n.id)).size).toBe(3);
  });

  it("refuses a duplicate id rather than overwriting the existing note", async () => {
    await notes.create("first", { id: "same" });
    await expect(notes.create("second", { id: "same" })).rejects.toThrow();
    expect((await notes.get("same"))?.raw_text).toBe("first");
  });
});

describe("notes.get", () => {
  it("returns null for an unknown id", async () => {
    expect(await notes.get("missing")).toBeNull();
  });
});

describe("notes.list", () => {
  it("returns notes newest first", async () => {
    await notes.create("old", { now: new Date("2026-01-01T00:00:00Z") });
    await notes.create("new", { now: new Date("2026-03-01T00:00:00Z") });
    await notes.create("mid", { now: new Date("2026-02-01T00:00:00Z") });
    expect((await notes.list()).map((n) => n.raw_text)).toEqual(["new", "mid", "old"]);
  });

  it("orders notes saved in the same millisecond by insertion", async () => {
    const now = new Date("2026-01-01T00:00:00Z");
    await notes.create("first", { now });
    await notes.create("second", { now });
    expect((await notes.list()).map((n) => n.raw_text)).toEqual(["second", "first"]);
  });
});

const PARSED: ParsedNote = {
  title: "Email Prof Okafor about extension",
  domain: "school",
  due: "2026-12-11T17:00:00.000Z",
  due_confidence: "fuzzy",
  recurrence: null,
  remind_before: null,
};

describe("notes.listUnenriched", () => {
  it("returns pending and failed notes, oldest first, and skips done ones", async () => {
    await notes.create("b", { id: "b", now: new Date("2026-01-02T00:00:00Z") });
    await notes.create("a", { id: "a", now: new Date("2026-01-01T00:00:00Z") });
    await notes.create("c", { id: "c", now: new Date("2026-01-03T00:00:00Z") });
    await notes.create("d", { id: "d", now: new Date("2026-01-04T00:00:00Z") });
    await notes.failEnrichment("b");
    await notes.completeEnrichment("c", PARSED);

    expect((await notes.listUnenriched()).map((n) => [n.id, n.enrichment_status])).toEqual([
      ["a", "pending"],
      ["b", "failed"],
      ["d", "pending"],
    ]);
  });
});

describe("notes.completeEnrichment", () => {
  it("writes the parsed fields and marks the note done, keeping raw_text", async () => {
    const created = await notes.create("email Prof Okafor about extension, due fri", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);

    expect(await notes.get("n1")).toEqual({
      ...created,
      ...PARSED,
      enrichment_status: "done",
    });
  });

  it("can complete a note that previously failed", async () => {
    await notes.create("x", { id: "n1" });
    await notes.failEnrichment("n1");
    await notes.completeEnrichment("n1", { ...PARSED, due: null, due_confidence: "none" });
    expect(await notes.get("n1")).toMatchObject({ enrichment_status: "done", due: null });
  });

  it("does not overwrite a note that is already done", async () => {
    await notes.create("x", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);
    await notes.completeEnrichment("n1", { ...PARSED, title: "Other" });
    await notes.failEnrichment("n1");
    expect(await notes.get("n1")).toMatchObject({ title: PARSED.title, enrichment_status: "done" });
  });

  it("ignores unknown ids", async () => {
    await notes.completeEnrichment("missing", PARSED);
    expect(count()).toBe(0);
  });
});

describe("notes.failEnrichment", () => {
  it("marks the note failed and leaves every other field alone", async () => {
    const created = await notes.create("call mom tomorrow 3pm", { id: "n1" });
    await notes.failEnrichment("n1");
    expect(await notes.get("n1")).toEqual({ ...created, enrichment_status: "failed" });
  });
});

describe("notes.setStatus", () => {
  it("marks a note done and reopens it, leaving every other field alone", async () => {
    const created = await notes.create("call mom", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);
    const enriched = await notes.get("n1");

    const at = new Date("2026-12-12T10:00:00.000Z");
    await notes.setStatus("n1", "done", at);
    expect(await notes.get("n1")).toEqual({
      ...enriched,
      status: "done",
      done_at: at.toISOString(),
    });

    // Marking it done again keeps when it was first archived.
    await notes.setStatus("n1", "done", new Date("2026-12-20T10:00:00.000Z"));
    expect((await notes.get("n1"))?.done_at).toBe(at.toISOString());

    // Reopening counts as having seen it: a due time already over doesn't go off again.
    const reopened = new Date("2026-12-21T10:00:00.000Z");
    await notes.setStatus("n1", "open", reopened);
    expect(await notes.get("n1")).toEqual({ ...enriched, reminded_at: reopened.toISOString() });
    expect(enriched?.raw_text).toBe(created.raw_text);
  });

  it("ignores unknown ids", async () => {
    await notes.setStatus("missing", "done");
    expect(count()).toBe(0);
  });
});

describe("notes.setTitle", () => {
  it("sets a trimmed title and leaves raw_text and everything else alone", async () => {
    await notes.create("call jordan tmrw 3:30", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);
    const before = await notes.get("n1");

    await notes.setTitle("n1", "  Call Jordan about the offer  ");
    expect(await notes.get("n1")).toEqual({ ...before, title: "Call Jordan about the offer" });
  });

  it("rejects a blank title", async () => {
    await notes.create("x", { id: "n1" });
    await expect(notes.setTitle("n1", "   ")).rejects.toBeInstanceOf(EmptyNoteError);
    expect((await notes.get("n1"))?.title).toBeNull();
  });

  it("keeps a title set before enrichment finishes", async () => {
    await notes.create("call jordan", { id: "n1" });
    await notes.setTitle("n1", "My title");
    await notes.completeEnrichment("n1", PARSED);
    expect(await notes.get("n1")).toMatchObject({
      title: "My title",
      domain: PARSED.domain,
      enrichment_status: "done",
    });
  });
});

describe("notes.setDetails", () => {
  it("writes title, domain and an exact due in one go, leaving raw_text alone", async () => {
    const created = await notes.create("call jordan tmrw 3:30", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);
    const before = await notes.get("n1");

    const at = new Date("2026-12-12T00:00:00.000Z");
    await notes.setDetails(
      "n1",
      {
        title: "  Call Jordan  ",
        domain: "career",
        due: { due: "2026-12-18T23:30:00.000Z", due_confidence: "exact" },
      },
      at,
    );
    expect(await notes.get("n1")).toEqual({
      ...before,
      armed_at: at.toISOString(),
      edited: EDITED.due,
      title: "Call Jordan",
      domain: "career",
      due: "2026-12-18T23:30:00.000Z",
      due_confidence: "exact",
    });
    expect((await notes.get("n1"))?.raw_text).toBe(created.raw_text);
  });

  it("touches only the fields it is given", async () => {
    await notes.create("call jordan", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);
    const before = await notes.get("n1");

    await notes.setDetails("n1", { domain: "personal" });
    expect(await notes.get("n1")).toEqual({ ...before, domain: "personal" });
    await notes.setDetails("n1", {});
    expect(await notes.get("n1")).toEqual({ ...before, domain: "personal" });
  });

  it("clears the due date to confidence none, and normalizes instants to UTC", async () => {
    await notes.create("x", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);

    await notes.setDetails("n1", { due: null });
    expect(await notes.get("n1")).toMatchObject({ due: null, due_confidence: "none" });

    await notes.setDetails("n1", {
      due: { due: "2026-12-18T09:00:00-08:00", due_confidence: "fuzzy" },
    });
    expect(await notes.get("n1")).toMatchObject({
      due: "2026-12-18T17:00:00.000Z",
      due_confidence: "fuzzy",
    });
  });

  it("moves a note back to Unsorted with a null domain", async () => {
    await notes.create("x", { id: "n1" });
    await notes.completeEnrichment("n1", PARSED);
    await notes.setDetails("n1", { domain: null });
    expect((await notes.get("n1"))?.domain).toBeNull();
  });

  it("rejects a blank title, an unknown domain and an invalid instant without writing", async () => {
    await notes.create("x", { id: "n1" });
    const before = await notes.get("n1");
    await expect(notes.setDetails("n1", { title: " ", domain: "school" })).rejects.toBeInstanceOf(
      EmptyNoteError,
    );
    await expect(
      notes.setDetails("n1", { domain: "work" as unknown as "school" }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      notes.setDetails("n1", { due: { due: "friday", due_confidence: "exact" } }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(await notes.get("n1")).toEqual(before);
  });

  it("sets and clears urgency, and enrichment leaves it alone", async () => {
    await notes.create("call jordan fri", { id: "n1" });
    await notes.setDetails("n1", { urgency: 3 });
    expect((await notes.get("n1"))?.urgency).toBe(3);
    await notes.completeEnrichment("n1", PARSED);
    expect((await notes.get("n1"))?.urgency).toBe(3);
    await notes.setDetails("n1", { urgency: null });
    expect((await notes.get("n1"))?.urgency).toBeNull();
  });

  it("rejects an unknown urgency in code and in the schema", async () => {
    await notes.create("x", { id: "n1" });
    await expect(notes.setDetails("n1", { urgency: 4 as unknown as 3 })).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(() => raw.prepare("UPDATE notes SET urgency = 0 WHERE id = 'n1'").run()).toThrow();
    expect((await notes.get("n1"))?.urgency).toBeNull();
  });

  it("adds urgency to notes saved before it existed, unset", () => {
    const old = new Database(":memory:");
    applyMigrations(old, 2);
    old
      .prepare(
        `INSERT INTO notes (id, raw_text, created_at) VALUES ('a', 'x', '2026-01-01T00:00:00Z')`,
      )
      .run();
    applyMigrations(old);
    expect(old.prepare("SELECT urgency FROM notes").get()).toEqual({ urgency: null });
  });

  it("keeps a domain and due set before enrichment finishes", async () => {
    await notes.create("call jordan fri", { id: "n1" });
    await notes.setDetails("n1", {
      domain: "personal",
      due: { due: "2026-12-19T01:00:00.000Z", due_confidence: "exact" },
    });
    await notes.completeEnrichment("n1", PARSED);
    expect(await notes.get("n1")).toMatchObject({
      title: PARSED.title,
      domain: "personal",
      due: "2026-12-19T01:00:00.000Z",
      due_confidence: "exact",
      enrichment_status: "done",
    });
  });
});

describe("dates read without a model", () => {
  const WHEN = {
    due: "2026-12-18T17:00:00.000Z",
    due_confidence: "exact",
    recurrence: "weekly",
    remind_before: 30,
  } as const;
  const NOW = new Date("2026-12-12T00:00:00.000Z");

  it("are written at once, and may move when the model sorts the note", async () => {
    await notes.create("x", { id: "n1", now: NOW });
    await notes.setWhen("n1", WHEN);
    expect(await notes.get("n1")).toMatchObject({ ...WHEN, enrichment_status: "pending" });
    const later = "2026-12-19T01:00:00.000Z";
    await notes.completeEnrichment("n1", { ...PARSED, ...WHEN, due: later }, NOW);
    expect(await notes.get("n1")).toMatchObject({ ...WHEN, due: later, title: PARSED.title });
  });

  it("stay put once they have passed", async () => {
    await notes.create("x", { id: "n1", now: NOW });
    await notes.setWhen("n1", WHEN);
    const after = new Date("2026-12-19T00:00:00.000Z");
    await notes.completeEnrichment("n1", { ...PARSED, due: "2026-12-20T00:00:00.000Z" }, after);
    expect((await notes.get("n1"))?.due).toBe(WHEN.due);
  });

  it("don't come back after the user clears them", async () => {
    await notes.create("x", { id: "n1", now: NOW });
    await notes.setDetails("n1", { due: { due: WHEN.due, due_confidence: "exact" } });
    await notes.setDetails("n1", { due: null, recurrence: null });
    await notes.setWhen("n1", WHEN);
    await notes.completeEnrichment("n1", { ...PARSED, ...WHEN }, NOW);
    expect(await notes.get("n1")).toMatchObject({
      due: null,
      due_confidence: "none",
      recurrence: null,
      remind_before: null,
    });
  });

  it("keep a reminder time the user picked", async () => {
    await notes.create("x", { id: "n1", now: NOW });
    await notes.setWhen("n1", WHEN);
    await notes.setDetails("n1", { remind_before: 60, snoozed_until: null }, NOW);
    await notes.completeEnrichment("n1", { ...PARSED, ...WHEN }, NOW);
    expect(await notes.get("n1")).toMatchObject({
      remind_before: 60,
      armed_at: NOW.toISOString(),
    });
    await expect(notes.setDetails("n1", { remind_before: 1.5 })).rejects.toBeInstanceOf(RangeError);
  });
});

describe("migration 7", () => {
  it("keeps every note as it was and sets nothing off", () => {
    const old = new Database(":memory:");
    applyMigrations(old, 6);
    const insert = old.prepare(
      `INSERT INTO notes (id, raw_text, due, due_confidence, recurrence, enrichment_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z')`,
    );
    insert.run("past", "call mom", "2020-01-01T17:00:00.000Z", "exact", null, "done");
    insert.run("ahead", "taxes", "2999-01-01T17:00:00.000Z", "fuzzy", "yearly", "done");
    insert.run("byhand", "rent", "2999-01-01T17:00:00.000Z", "fuzzy", "monthly", "pending");
    insert.run("plain", "milk", null, "none", null, "failed");
    const before = old.prepare("SELECT * FROM notes ORDER BY id").all() as object[];
    applyMigrations(old);
    const after = old.prepare("SELECT * FROM notes ORDER BY id").all() as Note[];
    expect(after).toMatchObject(before);
    const by = new Map(after.map((n) => [n.id, n]));
    expect(by.get("past")?.reminded_at).not.toBeNull();
    expect(by.get("ahead")).toMatchObject({ reminded_at: null, edited: 0 });
    // Only the user could have dated a note that wasn't sorted yet.
    expect(by.get("byhand")?.edited).toBe(EDITED.due | EDITED.recurrence);
    expect(by.get("plain")).toMatchObject({ reminded_at: null, edited: 0, remind_before: null });
  });
});

describe("schema constraints", () => {
  const insert = (column: string, value: string) =>
    raw
      .prepare(
        `INSERT INTO notes (id, raw_text, created_at, ${column}) VALUES ('x', 'text', '2026-01-01', ?)`,
      )
      .run(value);

  it.each([
    ["domain", "work"],
    ["due_confidence", "maybe"],
    ["status", "archived"],
    ["enrichment_status", "running"],
  ])("rejects invalid %s value %j", (column, value) => {
    expect(() => insert(column, value)).toThrow(/CHECK constraint/);
  });

  it("rejects blank raw_text even when written directly", () => {
    expect(() =>
      raw.prepare("INSERT INTO notes (id, raw_text, created_at) VALUES ('x', '  ', '2026')").run(),
    ).toThrow(/CHECK constraint/);
  });
});

describe("archive", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = new Date("2026-12-31T12:00:00.000Z");

  it("deletes the given note, archived or open, and no other", async () => {
    await notes.create("done one", { id: "d" });
    await notes.create("open one", { id: "o" });
    await notes.create("another", { id: "keep" });
    await notes.setStatus("d", "done");

    await notes.deleteNote("d");
    expect((await notes.list()).map((n) => n.id).sort()).toEqual(["keep", "o"]);
    await notes.deleteNote("o");
    expect((await notes.list()).map((n) => n.id)).toEqual(["keep"]);
  });

  it("purges notes archived more than 30 days ago and keeps the rest", async () => {
    for (const id of ["old", "recent", "open"]) await notes.create(id, { id });
    await notes.setStatus("old", "done", new Date(NOW.getTime() - 31 * DAY));
    await notes.setStatus("recent", "done", new Date(NOW.getTime() - 29 * DAY));

    expect(await notes.purgeArchived(NOW)).toBe(1);
    expect((await notes.list()).map((n) => n.id).sort()).toEqual(["open", "recent"]);
    expect(await notes.purgeArchived(NOW)).toBe(0);
  });
});

describe("repeating notes", () => {
  const NOW = new Date("2026-12-16T19:00:00.000Z");
  const NEXT = { id: "n2", due: "2026-12-17T17:00:00.000Z", due_confidence: "fuzzy" as const };

  it("rejects an unknown rule in code and in the schema", async () => {
    await notes.create("x", { id: "n1" });
    await expect(
      notes.setDetails("n1", { recurrence: "hourly" as unknown as "daily" }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(() =>
      raw.prepare("UPDATE notes SET recurrence = 'hourly' WHERE id = 'n1'").run(),
    ).toThrow(/CHECK constraint/);
  });

  it("takes the rule from enrichment unless the user set one", async () => {
    await notes.create("gym every day", { id: "a" });
    await notes.completeEnrichment("a", { ...PARSED, recurrence: "daily" });
    expect((await notes.get("a"))?.recurrence).toBe("daily");

    await notes.create("gym every day", { id: "b" });
    await notes.setDetails("b", { recurrence: "weekly" });
    await notes.completeEnrichment("b", { ...PARSED, recurrence: "daily" });
    expect((await notes.get("b"))?.recurrence).toBe("weekly");
  });

  it("archives the ticked note and adds the next one with the rule", async () => {
    await notes.create("gym every day", { id: "n1" });
    await notes.completeEnrichment("n1", { ...PARSED, title: "Gym", recurrence: "daily" });
    await notes.setDetails("n1", { urgency: 2, snoozed_until: "2026-12-16T20:00:00.000Z" });

    const next = await notes.completeRecurring("n1", NEXT, NOW);
    expect(next).toMatchObject({
      id: "n2",
      raw_text: "gym every day",
      title: "Gym",
      domain: "school",
      due: NEXT.due,
      due_confidence: "fuzzy",
      status: "open",
      enrichment_status: "done",
      created_at: NOW.toISOString(),
      urgency: 2,
      recurrence: "daily",
      snoozed_until: null,
    });
    expect(await notes.get("n1")).toMatchObject({
      raw_text: "gym every day",
      status: "done",
      done_at: NOW.toISOString(),
      recurrence: null,
      snoozed_until: null,
    });
  });

  it("does nothing for a one-off or archived note", async () => {
    await notes.create("x", { id: "n1" });
    expect(await notes.completeRecurring("n1", NEXT, NOW)).toBeNull();
    await notes.setDetails("n1", { recurrence: "daily" });
    await notes.setStatus("n1", "done");
    expect(await notes.completeRecurring("n1", NEXT, NOW)).toBeNull();
    expect(await notes.list()).toHaveLength(1);
  });

  it("undo deletes the copy and reopens the note with its rule", async () => {
    await notes.create("gym every day", { id: "n1" });
    await notes.setDetails("n1", { recurrence: "daily" });
    await notes.completeRecurring("n1", NEXT, NOW);

    await notes.undoRecurring("n1", "n2");
    expect((await notes.list()).map((n) => n.id)).toEqual(["n1"]);
    expect(await notes.get("n1")).toMatchObject({
      status: "open",
      done_at: null,
      recurrence: "daily",
    });
  });
});

describe("snooze", () => {
  it("sets and clears snoozed_until, normalized to UTC", async () => {
    await notes.create("x", { id: "n1" });
    await notes.setDetails("n1", { snoozed_until: "2026-12-16T12:00:00-08:00" });
    expect((await notes.get("n1"))?.snoozed_until).toBe("2026-12-16T20:00:00.000Z");
    await notes.setDetails("n1", { snoozed_until: null });
    expect((await notes.get("n1"))?.snoozed_until).toBeNull();
    await expect(notes.setDetails("n1", { snoozed_until: "later" })).rejects.toBeInstanceOf(
      RangeError,
    );
  });

  it("wakes when the due date changes or the note is ticked", async () => {
    await notes.create("x", { id: "n1" });
    const snooze = { snoozed_until: "2026-12-16T20:00:00.000Z" };
    await notes.setDetails("n1", snooze);
    await notes.setDetails("n1", { urgency: 3 });
    expect((await notes.get("n1"))?.snoozed_until).toBe(snooze.snoozed_until);
    await notes.setDetails("n1", { due: null });
    expect((await notes.get("n1"))?.snoozed_until).toBeNull();

    await notes.setDetails("n1", snooze);
    await notes.setStatus("n1", "done");
    expect((await notes.get("n1"))?.snoozed_until).toBeNull();
  });
});

describe("title undo", () => {
  it("clears a title so the note shows what was typed", async () => {
    await notes.create("call jordan", { id: "n1" });
    await notes.setDetails("n1", { title: "Call Jordan" });
    await notes.setDetails("n1", { title: null });
    expect(await notes.get("n1")).toMatchObject({ title: null, raw_text: "call jordan" });
  });
});

describe("import", () => {
  it("adds notes with every field and skips ids already here", async () => {
    const mine = await notes.create("mine", { id: "same" });
    const incoming = [
      { ...mine, raw_text: "theirs" },
      {
        ...mine,
        id: "new",
        raw_text: "imported",
        title: "Imported",
        status: "done" as const,
        done_at: "2026-12-01T00:00:00.000Z",
        urgency: 2 as const,
        recurrence: "weekly" as const,
      },
    ];
    expect(await notes.importNotes(incoming)).toBe(1);
    expect((await notes.get("same"))?.raw_text).toBe("mine");
    expect(await notes.get("new")).toEqual(incoming[1]);
    expect(await notes.importNotes(incoming)).toBe(0);
  });
});
