// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParseNote, ParseResult, ParsedNote } from "../domain/parser";
import { createNotesRepository, type NotesRepository } from "../db/notes";
import { createTestDriver } from "../test/sqliteDriver";
import { backoffDelay, createEnrichmentQueue, MAX_PROVIDER_ATTEMPTS } from "./queue";

const PARSED: ParsedNote = {
  title: "Call mom",
  domain: "personal",
  due: "2026-12-11T20:00:00.000Z",
  due_confidence: "exact",
  recurrence: null,
  remind_before: null,
};
const ok: ParseResult = { ok: true, note: PARSED };
const providerError: ParseResult = {
  ok: false,
  reason: "provider_error",
  message: "ECONNREFUSED",
  attempts: 1,
};
const invalidOutput: ParseResult = {
  ok: false,
  reason: "invalid_output",
  message: "bad JSON",
  attempts: 2,
};

let notes: NotesRepository;
let sleeps: number[];

beforeEach(() => {
  notes = createNotesRepository(createTestDriver().driver);
  sleeps = [];
});

/** parse_note that returns the given results in order, then repeats the last one. */
function scripted(...results: ParseResult[]) {
  return vi.fn<ParseNote>(async () => (results.length > 1 ? results.shift() : results[0]) ?? ok);
}

function queueWith(parseNote: ParseNote) {
  return createEnrichmentQueue({
    notes,
    parseNote,
    timeZone: () => "America/New_York",
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    log: () => {},
  });
}

describe("backoffDelay", () => {
  it("doubles from 2s and caps at 60s", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((a) => backoffDelay(a))).toEqual([
      2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000,
    ]);
  });
});

describe("enrichment queue", () => {
  it("writes parsed fields and marks the note done, keeping raw_text", async () => {
    const created = await notes.create("call mom tomorrow 3pm", {
      id: "n1",
      now: new Date("2026-12-10T18:00:00Z"),
    });
    const parseNote = scripted(ok);
    const queue = queueWith(parseNote);

    queue.enqueue("n1");
    await queue.idle();

    expect(await notes.get("n1")).toEqual({ ...created, ...PARSED, enrichment_status: "done" });
  });

  it("parses relative to the note's created_at in the configured zone", async () => {
    await notes.create("call mom tomorrow 3pm", {
      id: "n1",
      now: new Date("2026-12-10T18:00:00Z"),
    });
    const parseNote = scripted(ok);
    const queue = queueWith(parseNote);

    queue.enqueue("n1");
    await queue.idle();

    expect(parseNote).toHaveBeenCalledWith(
      "call mom tomorrow 3pm",
      new Date("2026-12-10T18:00:00Z"),
      "America/New_York",
    );
  });

  it("marks invalid output failed at once and leaves raw_text and fields alone", async () => {
    const created = await notes.create("asdf", { id: "n1" });
    const parseNote = scripted(invalidOutput);
    const queue = queueWith(parseNote);

    queue.enqueue("n1");
    await queue.idle();

    expect(parseNote).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
    expect(await notes.get("n1")).toEqual({ ...created, enrichment_status: "failed" });
  });

  it("retries provider errors with backoff and succeeds", async () => {
    await notes.create("x", { id: "n1" });
    const parseNote = scripted(providerError, providerError, ok);
    const queue = queueWith(parseNote);

    queue.enqueue("n1");
    await queue.idle();

    expect(parseNote).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([2_000, 4_000]);
    expect((await notes.get("n1"))?.enrichment_status).toBe("done");
  });

  it("marks the note failed after the last provider attempt", async () => {
    const created = await notes.create("x", { id: "n1" });
    const parseNote = scripted(providerError);
    const queue = queueWith(parseNote);

    queue.enqueue("n1");
    await queue.idle();

    expect(parseNote).toHaveBeenCalledTimes(MAX_PROVIDER_ATTEMPTS);
    expect(sleeps).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(await notes.get("n1")).toEqual({ ...created, enrichment_status: "failed" });
  });

  it("tries once while the provider is down, and sorts everything once it is back", async () => {
    for (const id of ["n1", "n2", "n3"]) await notes.create("x", { id });
    let up = false;
    const parseNote = vi.fn<ParseNote>(async () => (up ? ok : providerError));
    const queue = queueWith(parseNote);
    queue.enqueue("n1");
    await queue.idle();
    expect(queue.down).toBe(true);
    parseNote.mockClear();

    queue.enqueue("n2");
    await queue.idle();
    expect(parseNote).toHaveBeenCalledTimes(1);

    up = true;
    await queue.retry();
    await queue.idle();
    expect(queue.down).toBe(false);
    expect((await notes.list()).map((n) => n.enrichment_status)).toEqual(["done", "done", "done"]);
  });

  it("processes notes one at a time, in order, ignoring duplicates", async () => {
    await notes.create("a", { id: "a" });
    await notes.create("b", { id: "b" });
    let inFlight = 0;
    let maxInFlight = 0;
    const seen: string[] = [];
    const parseNote: ParseNote = async (text) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      seen.push(text);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return ok;
    };
    const queue = queueWith(parseNote);

    queue.enqueue("a");
    queue.enqueue("a");
    queue.enqueue("b");
    queue.enqueue("b");
    await queue.idle();

    expect(seen).toEqual(["a", "b"]);
    expect(maxInFlight).toBe(1);
  });

  it("picks up a note enqueued while another is in progress", async () => {
    await notes.create("a", { id: "a" });
    await notes.create("b", { id: "b" });
    const queue = queueWith(scripted(ok));
    queue.enqueue("a");
    await Promise.resolve();
    queue.enqueue("b");
    await queue.idle();
    expect((await notes.get("b"))?.enrichment_status).toBe("done");
  });

  it("skips unknown ids and notes that are already done", async () => {
    await notes.create("done", { id: "d" });
    await notes.completeEnrichment("d", PARSED);
    const parseNote = scripted(ok);
    const queue = queueWith(parseNote);

    queue.enqueue("missing");
    queue.enqueue("d");
    await queue.idle();

    expect(parseNote).not.toHaveBeenCalled();
  });

  it("resume queues pending and failed notes oldest first", async () => {
    await notes.create("new", { id: "new", now: new Date("2026-01-03T00:00:00Z") });
    await notes.create("old", { id: "old", now: new Date("2026-01-01T00:00:00Z") });
    await notes.create("mid", { id: "mid", now: new Date("2026-01-02T00:00:00Z") });
    await notes.create("done", { id: "done", now: new Date("2026-01-02T12:00:00Z") });
    await notes.failEnrichment("mid");
    await notes.completeEnrichment("done", PARSED);
    const parseNote = scripted(ok);
    const queue = queueWith(parseNote);

    expect(await queue.resume()).toBe(3);
    await queue.idle();

    expect(parseNote.mock.calls.map(([text]) => text)).toEqual(["old", "mid", "new"]);
    expect((await notes.listUnenriched()).length).toBe(0);
  });

  it("keeps going after a storage error and leaves that note for the next resume", async () => {
    await notes.create("a", { id: "a" });
    await notes.create("b", { id: "b" });
    const log = vi.fn();
    const queue = createEnrichmentQueue({
      notes: {
        ...notes,
        completeEnrichment: async (id, parsed) => {
          if (id === "a") throw new Error("database is locked");
          return notes.completeEnrichment(id, parsed);
        },
      },
      parseNote: scripted(ok),
      timeZone: () => "UTC",
      log,
    });

    queue.enqueue("a");
    queue.enqueue("b");
    await queue.idle();

    expect(log).toHaveBeenCalledWith("note a: database is locked");
    expect((await notes.get("a"))?.enrichment_status).toBe("pending");
    expect((await notes.get("b"))?.enrichment_status).toBe("done");
  });
});
