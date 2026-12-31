// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createNotesRepository, type NotesRepository } from "../db/notes";
import { createThreadsRepository, type ThreadsRepository } from "../db/threads";
import { nextReminder } from "../domain/reminder";
import { readText } from "../llm/title";
import { createTestDriver } from "../test/sqliteDriver";
import { createNotesService, type NotesService } from "./service";

const TZ = "America/Los_Angeles";
let clock: Date;
let notes: NotesRepository;
let threads: ThreadsRepository;
let service: NotesService;
const enqueue = vi.fn<(id: string) => void>();
const changed = vi.fn();

beforeEach(() => {
  clock = new Date("2026-12-10T18:00:00.000Z"); // Thu, 10:00 in Los Angeles
  enqueue.mockReset();
  changed.mockReset();
  const { driver } = createTestDriver();
  notes = createNotesRepository(driver);
  threads = createThreadsRepository(driver);
  service = createNotesService({
    notes,
    threads,
    loadReader: async () => readText,
    enqueue,
    changed,
    now: () => clock,
    timeZone: () => TZ,
  });
});

/** Saves a note and waits until its dates are read. */
async function save(text: string) {
  const { id } = await service.saveNote(text);
  await vi.waitFor(() => expect(enqueue).toHaveBeenCalledWith(id));
  const note = await notes.get(id);
  if (!note) throw new Error("not saved");
  return note;
}
const open = async () => (await notes.list()).filter((n) => n.status === "open");

describe("saving", () => {
  it("reads the date and reminder without a model, and queues the note", async () => {
    const note = await save("turn in homework tomorrow 9am, remind me at 7am");
    expect(note).toMatchObject({
      raw_text: "turn in homework tomorrow 9am, remind me at 7am",
      due: "2026-12-11T17:00:00.000Z",
      remind_before: 120,
      enrichment_status: "pending",
    });
    expect(nextReminder(note, clock)?.at.toISOString()).toBe("2026-12-11T15:00:00.000Z");
  });

  it("reminds of 'every day' from the start", async () => {
    const note = await save("take vitamins every day");
    expect(note).toMatchObject({ recurrence: "daily", due: "2026-12-11T17:00:00.000Z" });
    expect(nextReminder(note, clock)).not.toBeNull();
  });

  it("still saves and queues when the dates can't be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = createNotesService({
      notes,
      threads,
      loadReader: () => Promise.reject(new Error("no chunk")),
      enqueue,
      changed,
    });
    const { id } = await broken.saveNote("call mom at 5pm");
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledWith(id));
    expect((await notes.get(id))?.raw_text).toBe("call mom at 5pm");
    warn.mockRestore();
  });

  it("keeps '6:30' whole, and files 'for Sam meeting: …' in its thread", async () => {
    const dinner = await save("dinner with Priya friday");
    const wine = await save("for dinner at 6:30 bring wine");
    expect(wine.raw_text).toBe("for dinner at 6:30 bring wine");
    expect(wine.id).not.toBe(dinner.id);

    const meeting = await save("Sam meeting friday 3pm");
    const target = await service.saveNote("for Sam meeting: ask about budget");
    expect(target.id).toBe(meeting.id);
    expect((await threads.get(meeting.id))?.body).toContain("- ask about budget");
    expect(await notes.list()).toHaveLength(3);
  });

  it("adds a captured line to a thread being edited without losing either", async () => {
    const meeting = await save("Sam meeting friday 3pm");
    await threads.save(meeting.id, "- budget");
    await service.saveNote("for Sam meeting: travel");
    await threads.save(meeting.id, "- budget 2027", { base: "- budget" });
    expect((await threads.get(meeting.id))?.body).toBe("- budget 2027\n- travel");
  });
});

describe("repeating notes", () => {
  it("ticked right after typing still repeats", async () => {
    const { id } = await service.saveNote("water plants every day");
    const nextId = await service.setStatus(id, "done");
    expect(nextId).not.toBeNull();
    expect(await notes.get(nextId ?? "")).toMatchObject({ recurrence: "daily", status: "open" });
    // The copy isn't sorted yet either: the model gets it too.
    expect(enqueue).toHaveBeenCalledWith(nextId);
  });

  it("un-ticking takes the copy back, whichever way it is reopened", async () => {
    const note = await save("water plants every day");
    await service.setStatus(note.id, "done");
    await service.setStatus(note.id, "open");
    const left = await notes.list();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: note.id, status: "open", recurrence: "daily" });
  });

  it("keeps the series going when an old one is restored from the Archive", async () => {
    const note = await save("take vitamins every day at 9am");
    await service.setStatus(note.id, "done");
    const [copy] = await open();
    clock = new Date("2026-12-13T18:00:00.000Z"); // three days on
    await service.setStatus(note.id, "open");
    expect((await open()).map((n) => n.id).sort()).toEqual([note.id, copy?.id].sort());
    expect(await notes.get(note.id)).toMatchObject({ status: "open", recurrence: null });
    expect(await notes.get(copy?.id ?? "")).toMatchObject({ recurrence: "daily" });
  });

  it("un-ticking keeps an urgency or domain set on the copy", async () => {
    const note = await save("take vitamins every day at 9am");
    const nextId = (await service.setStatus(note.id, "done")) ?? "";
    await service.setDetails(nextId, { urgency: 3, domain: "personal" });
    await service.setStatus(note.id, "open");
    expect(await open()).toMatchObject([{ id: note.id, urgency: 3, domain: "personal" }]);
  });

  it("keeps a copy that was worked on, and reopens the old one as a one-off", async () => {
    const note = await save("water plants every day");
    const nextId = (await service.setStatus(note.id, "done")) ?? "";
    await threads.save(nextId, "- use the blue can");
    await service.setStatus(note.id, "open");
    expect((await open()).map((n) => [n.id, n.recurrence]).sort()).toEqual(
      [
        [note.id, null],
        [nextId, "daily"],
      ].sort(),
    );
  });

  it("carries an early reminder on, and a later sort can't move the copy's date", async () => {
    const note = await save("standup every day at 9am remind me 10 min before");
    clock = new Date("2026-12-11T17:05:00.000Z");
    const nextId = (await service.setStatus(note.id, "done")) ?? "";
    const copy = await notes.get(nextId);
    expect(copy).toMatchObject({ due: "2026-12-12T17:00:00.000Z", remind_before: 10 });
    await notes.completeEnrichment(nextId, {
      title: "Standup",
      domain: "career",
      due: note.due,
      due_confidence: "exact",
      recurrence: null,
      remind_before: null,
    });
    expect(await notes.get(nextId)).toMatchObject({
      title: "Standup",
      due: "2026-12-12T17:00:00.000Z",
      recurrence: "daily",
      remind_before: 10,
    });
  });
});

describe("banners", () => {
  it("Done ticks an open note once", async () => {
    const note = await save("water plants every day");
    await service.finish(note.id);
    await service.finish(note.id);
    expect(await notes.list()).toHaveLength(2);
    expect((await notes.get(note.id))?.status).toBe("done");
  });

  it("snooze brings it back later", async () => {
    const note = await save("call mom at 5pm");
    await service.snooze(note.id, "10m");
    expect((await notes.get(note.id))?.snoozed_until).toBe("2026-12-10T18:10:00.000Z");
  });
});

describe("rewordLinked", () => {
  it("moves the reminder when the line's date changes, keeping its title", async () => {
    const note = await save("send deck friday");
    await notes.setDetails(note.id, { title: "Send the deck" });
    await service.rewordLinked(note.id, "send deck friday", "send deck monday 3pm");
    expect(await notes.get(note.id)).toMatchObject({
      title: "Send the deck",
      due: "2026-12-14T23:00:00.000Z",
      due_confidence: "exact",
      raw_text: "send deck friday",
    });
  });

  it("retitles it when the words change, and leaves the date alone", async () => {
    const note = await save("send deck friday");
    await service.rewordLinked(note.id, "send deck friday", "send slides friday");
    expect(await notes.get(note.id)).toMatchObject({ title: "Send slides", due: note.due });
  });

  it("keeps the date when the new line has none", async () => {
    const note = await save("send deck friday");
    await service.rewordLinked(note.id, "send deck friday", "send deck");
    expect(await notes.get(note.id)).toMatchObject({ due: note.due });
  });
});

describe("catchUp", () => {
  it("dates old notes no model sorted, without setting off ones already over", async () => {
    await notes.create("call mom friday 3pm", { id: "ahead", now: clock });
    await notes.create("call dad at 9am", { id: "over", now: new Date("2026-12-10T10:00:00Z") });
    await service.catchUp();
    expect((await notes.get("ahead"))?.due).toBe("2026-12-11T23:00:00.000Z");
    const over = await notes.get("over");
    expect(over?.due).toBe("2026-12-10T17:00:00.000Z");
    expect(over && nextReminder(over, clock)).toBeNull();
  });

  it("starts repeating notes that never had a date, unless the user cleared it", async () => {
    const parsed = {
      title: "Vitamins",
      domain: "personal",
      due: null,
      due_confidence: "none",
      recurrence: "daily",
      remind_before: null,
    } as const;
    for (const id of ["old", "cleared"]) {
      await notes.create("vitamins every day", { id, now: clock });
      await notes.completeEnrichment(id, parsed);
    }
    await notes.setDetails("cleared", { due: null });
    await service.catchUp();
    expect((await notes.get("old"))?.due).toBe("2026-12-11T17:00:00.000Z");
    expect((await notes.get("cleared"))?.due).toBeNull();
  });
});
