// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import {
  backupName,
  exportName,
  parseExport,
  parseExportData,
  toCsv,
  toJson,
} from "./exportFormat";

const NOW = new Date("2026-12-16T19:30:05.000Z");
const LA = "America/Los_Angeles";

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    raw_text: `raw ${id}`,
    title: `Title ${id}`,
    domain: "school",
    due: "2026-12-18T17:00:00.000Z",
    due_confidence: "fuzzy",
    status: "open",
    enrichment_status: "done",
    created_at: "2026-12-10T00:00:00.000Z",
    done_at: null,
    urgency: 2,
    recurrence: "weekly",
    snoozed_until: null,
    ...overrides,
  };
}

describe("JSON", () => {
  it("round-trips every field", () => {
    const notes = [
      note("a"),
      note("b", { status: "done", done_at: NOW.toISOString(), title: null }),
    ];
    const text = toJson(notes, NOW);
    expect(JSON.parse(text)).toMatchObject({
      app: "flow",
      version: 1,
      exported_at: NOW.toISOString(),
    });
    expect(parseExport(text)).toEqual(notes);
  });

  it("reads exports from before repeat and snooze existed", () => {
    const old: Partial<Note> = note("a");
    delete old.recurrence;
    delete old.snoozed_until;
    const text = JSON.stringify({ app: "flow", version: 1, notes: [old] });
    expect(parseExport(text)).toEqual([{ ...old, recurrence: null, snoozed_until: null }]);
  });

  it.each([
    ["not JSON", "nope", /not JSON/],
    ["another app's file", JSON.stringify({ notes: [] }), /isn't a flow export/],
    ["a newer format", JSON.stringify({ app: "flow", version: 99, notes: [] }), /newer version/],
    [
      "a bad field",
      JSON.stringify({ app: "flow", version: 1, notes: [{ ...note("a"), domain: "work" }] }),
      /notes\.0\.domain/,
    ],
    [
      "blank text",
      JSON.stringify({ app: "flow", version: 1, notes: [{ ...note("a"), raw_text: " " }] }),
      /raw_text/,
    ],
  ])("rejects %s", (_, text, error) => {
    expect(() => parseExport(text)).toThrow(error);
  });
});

describe("threads in JSON", () => {
  const thread = {
    note_id: "a",
    body: "# Agenda\n- budget",
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    prompted_at: null,
  };

  it("round-trips threads", () => {
    expect(parseExportData(toJson([note("a")], NOW, [thread]))).toEqual({
      notes: [note("a")],
      threads: [thread],
    });
  });

  it("reads exports from before threads existed, and leaves the key out when there are none", () => {
    const json = toJson([note("a")], NOW);
    expect(JSON.parse(json)).not.toHaveProperty("threads");
    expect(parseExportData(json).threads).toEqual([]);
  });
});

describe("CSV", () => {
  it("writes a header and quotes what needs it", () => {
    const csv = toCsv([
      note("a", { raw_text: 'say "hi", then\nleave', title: "=SUM(A1)", urgency: null }),
    ]);
    const [header, row] = csv.split("\r\n");
    expect(header).toBe(
      "id,title,raw_text,domain,due,due_confidence,status,urgency,recurrence,snoozed_until,created_at,done_at",
    );
    expect(row).toBe(
      `a,'=SUM(A1),"say ""hi"", then\nleave",school,2026-12-18T17:00:00.000Z,fuzzy,open,,weekly,,2026-12-10T00:00:00.000Z,`,
    );
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});

describe("file names", () => {
  it("dates exports and backups in the user's zone", () => {
    expect(exportName("csv", NOW, LA)).toBe("flow-notes-2026-12-16.csv");
    expect(backupName(NOW, LA, true)).toBe("flow-2026-12-16.json");
    expect(backupName(NOW, LA, false)).toBe("flow-2026-12-16-113005.json");
    expect(exportName("json", NOW, "Asia/Tokyo")).toBe("flow-notes-2026-12-17.json");
  });
});
