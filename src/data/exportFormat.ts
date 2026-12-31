import { z } from "zod";
import {
  DOMAINS,
  DUE_CONFIDENCES,
  EDITED,
  RECURRENCES,
  URGENCIES,
  type Note,
} from "../domain/note";
import type { Thread } from "../domain/thread";
import { zonedWallClock } from "../domain/time";

/**
 * Export, backup and import formats. JSON keeps every field (and is what
 * import and backups read); CSV is for spreadsheets. Pure: no file access.
 */

/** Bumped when the JSON shape changes in a way old readers can't follow. */
export const EXPORT_VERSION = 1;

const iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "not a date");

const NoteSchema = z
  .object({
    id: z.string().min(1),
    raw_text: z.string().refine((s) => s.trim().length > 0, "empty"),
    title: z.string().nullable(),
    domain: z.enum(DOMAINS).nullable(),
    due: iso.nullable(),
    due_confidence: z.enum(DUE_CONFIDENCES),
    status: z.enum(["open", "done"]),
    enrichment_status: z.enum(["pending", "done", "failed"]),
    created_at: iso,
    done_at: iso.nullable(),
    urgency: z
      .number()
      .refine((n): n is (typeof URGENCIES)[number] => URGENCIES.some((u) => u === n))
      .nullable(),
    // Fields added after the first export: missing means unset.
    recurrence: z.enum(RECURRENCES).nullable().default(null),
    snoozed_until: iso.nullable().default(null),
    remind_before: z.number().int().nullable().default(null),
    armed_at: iso.nullable().default(null),
    reminded_at: iso.nullable().default(null),
    recurrence_day: z.number().int().min(1).max(31).nullable().default(null),
    repeat_of: z.string().nullable().default(null),
    edited: z.number().int().min(0).optional(),
  })
  // Files from before `edited`: only the user could set a date or repeat on a note that
  // wasn't sorted yet, so sorting it now must keep them (as migration 0007 does).
  .transform((n) => ({
    ...n,
    edited:
      n.edited ??
      (n.enrichment_status === "done"
        ? 0
        : (n.due === null ? 0 : EDITED.due) | (n.recurrence === null ? 0 : EDITED.recurrence)),
  }));

const ThreadSchema = z.object({
  note_id: z.string().min(1),
  body: z.string(),
  created_at: iso,
  updated_at: iso,
  prompted_at: iso.nullable().default(null),
});

const ExportSchema = z.object({
  app: z.literal("flow"),
  version: z.number().int().max(EXPORT_VERSION),
  notes: z.array(NoteSchema),
  // Added after the first export (older files have none; older flows ignore it).
  threads: z.array(ThreadSchema).default([]),
});

/** Every note (and thread) as pretty JSON, with when it was made. */
export function toJson(notes: readonly Note[], now: Date, threads: readonly Thread[] = []): string {
  const doc = {
    app: "flow",
    version: EXPORT_VERSION,
    exported_at: now.toISOString(),
    notes,
    ...(threads.length > 0 ? { threads } : {}),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

const CSV_COLUMNS = [
  "id",
  "title",
  "raw_text",
  "domain",
  "due",
  "due_confidence",
  "status",
  "urgency",
  "recurrence",
  "snoozed_until",
  "remind_before",
  "created_at",
  "done_at",
] as const satisfies readonly (keyof Note)[];

function csvCell(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  // Quote anything with a delimiter, quote or line break; a leading = + - @
  // is prefixed so spreadsheets don't run it as a formula.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row per note, with a header. CRLF line ends, as spreadsheets expect. */
export function toCsv(notes: readonly Note[]): string {
  const rows = [
    CSV_COLUMNS.join(","),
    ...notes.map((n) => CSV_COLUMNS.map((c) => csvCell(n[c])).join(",")),
  ];
  return `${rows.join("\r\n")}\r\n`;
}

/** The notes in a flow JSON export or backup (see parseExportData). */
export function parseExport(text: string): Note[] {
  return parseExportData(text).notes;
}

/**
 * The notes and threads in a flow JSON export or backup. Throws a readable
 * error for anything else (other files, a newer flow's format, bad fields).
 */
export function parseExportData(text: string): { notes: Note[]; threads: Thread[] } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a flow export (not JSON).");
  }
  const parsed = ExportSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === "version") {
      throw new Error("That export is from a newer version of flow. Update flow first.");
    }
    const where = issue ? ` (${issue.path.join(".")}: ${issue.message})` : "";
    throw new Error(`That file isn't a flow export${where}.`);
  }
  return { notes: parsed.data.notes, threads: parsed.data.threads };
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

function localDay(now: Date, tz: string): string {
  const w = zonedWallClock(now, tz);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}

/** `flow-notes-2026-12-16.json` (or .csv), dated in `tz`. */
export function exportName(format: "json" | "csv", now: Date, tz: string): string {
  return `flow-notes-${localDay(now, tz)}.${format}`;
}

/**
 * A backup's file name: `flow-2026-12-16.json` for the one made at launch
 * (one a day), `flow-2026-12-16-193005.json` for one made by hand.
 */
export function backupName(now: Date, tz: string, auto: boolean): string {
  if (auto) return `flow-${localDay(now, tz)}.json`;
  const w = zonedWallClock(now, tz);
  return `flow-${localDay(now, tz)}-${pad(w.hour)}${pad(w.minute)}${pad(w.second)}.json`;
}
