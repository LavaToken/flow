// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createNotesRepository, type NotesRepository } from "../db/notes";
import { createTestDriver } from "../test/sqliteDriver";
import { createDataActions, type DataDeps } from "./actions";
import { toJson } from "./exportFormat";

const NOW = new Date("2026-12-16T19:30:05.000Z");
let notes: NotesRepository;
let deps: DataDeps & {
  writeBackup: ReturnType<typeof vi.fn<DataDeps["writeBackup"]>>;
  saveExport: ReturnType<typeof vi.fn<DataDeps["saveExport"]>>;
};

beforeEach(() => {
  notes = createNotesRepository(createTestDriver().driver);
  deps = {
    listNotes: () => notes.list(),
    importNotes: (incoming) => notes.importNotes(incoming),
    writeBackup: vi.fn<DataDeps["writeBackup"]>(async (name) => `/backups/${name}`),
    saveExport: vi.fn<DataDeps["saveExport"]>(async (name) => `/Downloads/${name}`),
    now: () => NOW,
    timeZone: () => "America/Los_Angeles",
  };
});

describe("createDataActions", () => {
  it("exports every note, open and archived, as JSON or CSV", async () => {
    await notes.create("open one", { id: "a" });
    await notes.create("done one", { id: "b" });
    await notes.setStatus("b", "done");
    const actions = createDataActions(deps);

    expect(await actions.exportNotes("json")).toBe("/Downloads/flow-notes-2026-12-16.json");
    expect(deps.saveExport.mock.lastCall?.[1]).toBe(toJson(await notes.list(), NOW));

    await actions.exportNotes("csv");
    expect(deps.saveExport.mock.lastCall?.[0]).toBe("flow-notes-2026-12-16.csv");
    expect(deps.saveExport.mock.lastCall?.[1].split("\r\n")).toHaveLength(4);
  });

  it("backs up by hand with the time, and at launch once a day", async () => {
    const actions = createDataActions(deps);
    await actions.backupNow();
    expect(deps.writeBackup).toHaveBeenLastCalledWith(
      "flow-2026-12-16-113005.json",
      expect.any(String),
      false,
    );
    await actions.autoBackup();
    expect(deps.writeBackup).toHaveBeenLastCalledWith(
      "flow-2026-12-16.json",
      expect.any(String),
      true,
    );
  });

  it("imports a backup into an empty flow, then skips what is already there", async () => {
    await notes.create("first", { id: "a" });
    await notes.setDetails("a", { urgency: 3, recurrence: "daily" });
    const backup = toJson(await notes.list(), NOW);

    const onImported = vi.fn();
    const empty = createNotesRepository(createTestDriver().driver);
    const fresh = createDataActions({
      ...deps,
      listNotes: () => empty.list(),
      importNotes: (incoming) => empty.importNotes(incoming),
      onImported,
    });
    expect(await fresh.importText(backup)).toEqual({ added: 1, skipped: 0 });
    expect(await empty.list()).toEqual(await notes.list());
    expect(onImported).toHaveBeenCalledWith([expect.objectContaining({ id: "a" })]);

    expect(await fresh.importText(backup)).toEqual({ added: 0, skipped: 1 });
  });

  it("rejects a file that isn't an export and adds nothing", async () => {
    const actions = createDataActions(deps);
    await expect(actions.importText("{}")).rejects.toThrow(/isn't a flow export/);
    expect(await notes.list()).toEqual([]);
  });
});
