// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";
import { createTestDriver } from "../test/sqliteDriver";
import { createNotesRepository, type NotesRepository } from "./notes";
import { createThreadsRepository, type ThreadsRepository } from "./threads";

const NOW = new Date("2026-12-18T22:00:00.000Z");
const LATER = new Date("2026-12-18T22:05:00.000Z");

let raw: Database.Database;
let notes: NotesRepository;
let threads: ThreadsRepository;

beforeEach(async () => {
  const test = createTestDriver();
  raw = test.raw;
  notes = createNotesRepository(test.driver);
  threads = createThreadsRepository(test.driver);
  await notes.create("Meeting with Sam tue 3pm", { id: "n1", now: NOW });
});

const count = () => (raw.prepare("SELECT COUNT(*) AS n FROM threads").get() as { n: number }).n;

describe("threads table", () => {
  it("has one row per note, keyed by note_id", () => {
    const columns = (raw.prepare("PRAGMA table_info(threads)").all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns).toEqual(["note_id", "body", "created_at", "updated_at", "prompted_at"]);
  });
});

describe("ThreadsRepository", () => {
  it("creates a thread on first save and updates it after", async () => {
    await threads.save("n1", "- budget", { now: NOW });
    await threads.save("n1", "- budget\n- hiring", { now: LATER });
    expect(count()).toBe(1);
    expect(await threads.get("n1")).toEqual({
      note_id: "n1",
      body: "- budget\n- hiring",
      created_at: NOW.toISOString(),
      updated_at: LATER.toISOString(),
      prompted_at: null,
    });
  });

  it("merges with lines that came in since the edit started", async () => {
    await threads.save("n1", "- budget", { now: NOW });
    // The capture bar adds a line while the page is open…
    await threads.save("n1", "- budget\n- ask about hiring", { base: "- budget" });
    // …and the page, which hasn't seen it, saves its own.
    const saved = await threads.save("n1", "- budget 2027\n- travel", { base: "- budget" });
    expect(saved).toBe("- budget 2027\n- travel\n- ask about hiring");
    expect((await threads.get("n1"))?.body).toBe(saved);
  });

  it("keeps a line added while the page was being cleared", async () => {
    await threads.save("n1", "- budget\n- new", { now: NOW });
    expect(await threads.save("n1", "", { base: "- budget" })).toBe("- new");
  });

  it("tries again when the body changes between its read and its write", async () => {
    await threads.save("n1", "- budget", { now: NOW });
    let raced = false;
    const racing = createThreadsRepository({
      select: async <T>(sql: string, params: (string | number | null)[] = []) =>
        raw.prepare(sql).all(...params) as T[],
      execute: async (sql, params = []) => {
        if (!raced) {
          raced = true;
          raw.prepare("UPDATE threads SET body = '- budget\n- theirs'").run();
        }
        raw.prepare(sql).run(...params);
      },
    });
    expect(await racing.save("n1", "- budget\n- mine", { base: "- budget" })).toBe(
      "- budget\n- mine\n- theirs",
    );
  });

  it("removes a thread saved blank", async () => {
    await threads.save("n1", "- budget", { now: NOW });
    await threads.save("n1", "  ", { now: LATER });
    expect(await threads.get("n1")).toBeNull();
  });

  it("keeps an emptied thread that was prompted, so it isn't asked again", async () => {
    await threads.markPrompted("n1", NOW);
    await threads.save("n1", "- notes", { now: LATER });
    await threads.save("n1", "", { now: LATER });
    expect(await threads.get("n1")).toMatchObject({ body: "", prompted_at: NOW.toISOString() });
  });

  it("marks the prompt once, keeping the first time", async () => {
    await threads.save("n1", "- a", { now: NOW });
    await threads.markPrompted("n1", NOW);
    await threads.markPrompted("n1", LATER);
    expect(await threads.get("n1")).toMatchObject({ body: "- a", prompted_at: NOW.toISOString() });
  });

  it("imports threads for notes that are here and have none", async () => {
    await notes.create("other", { id: "n2", now: NOW });
    await threads.save("n1", "- mine", { now: NOW });
    const base = { created_at: NOW.toISOString(), updated_at: NOW.toISOString() };
    const added = await threads.importThreads([
      { note_id: "n1", body: "- theirs", prompted_at: null, ...base },
      { note_id: "n2", body: "- new", prompted_at: null, ...base },
      { note_id: "gone", body: "- orphan", prompted_at: null, ...base },
    ]);
    expect(added).toBe(1);
    expect((await threads.get("n1"))?.body).toBe("- mine");
    expect((await threads.get("n2"))?.body).toBe("- new");
    expect(await threads.get("gone")).toBeNull();
  });

  it("goes when its note is deleted from the archive or purged", async () => {
    await notes.create("old", { id: "n2", now: NOW });
    await threads.save("n1", "- a", { now: NOW });
    await threads.save("n2", "- b", { now: NOW });
    await notes.setStatus("n1", "done", NOW);
    await notes.deleteNote("n1");
    expect(await threads.get("n1")).toBeNull();
    await notes.setStatus("n2", "done", new Date("2026-10-01T00:00:00Z"));
    await notes.purgeArchived(NOW);
    expect(count()).toBe(0);
  });

  it("goes when its open note is deleted", async () => {
    await threads.save("n1", "- a", { now: NOW });
    await notes.deleteNote("n1");
    expect(await threads.get("n1")).toBeNull();
  });

  it("stays with an archived note until the note is deleted", async () => {
    await threads.save("n1", "- a", { now: NOW });
    await notes.setStatus("n1", "done", NOW);
    expect(await threads.get("n1")).not.toBeNull();
  });
});
