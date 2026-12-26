import type { Note } from "../domain/note";
import type { Thread } from "../domain/thread";
import { backupName, exportName, parseExportData, toCsv, toJson } from "./exportFormat";

/** What export, backup and import need; passed in so they can be tested. */
export interface DataDeps {
  listNotes: () => Promise<Note[]>;
  importNotes: (notes: readonly Note[]) => Promise<number>;
  /** Threads go into JSON exports and backups. Without these, only notes do. */
  listThreads?: () => Promise<Thread[]>;
  importThreads?: (threads: readonly Thread[]) => Promise<number>;
  writeBackup: (name: string, contents: string, auto: boolean) => Promise<string | null>;
  saveExport: (name: string, contents: string) => Promise<string>;
  /** Tells the other windows; `added` are the new notes (pending ones get sorted). */
  onImported?: (added: readonly Note[]) => void;
  now?: () => Date;
  timeZone?: () => string;
}

export interface DataActions {
  /** Saves every note to Downloads. Resolves to the file's path. */
  exportNotes: (format: "json" | "csv") => Promise<string>;
  /** Saves a backup now. Resolves to its path. */
  backupNow: () => Promise<string>;
  /** The launch backup: at most one a day. Resolves to its path, or null if skipped. */
  autoBackup: () => Promise<string | null>;
  /** Adds the notes in a JSON export or backup; existing ids are skipped. Resolves to the count. */
  importText: (text: string) => Promise<{ added: number; skipped: number }>;
}

export function createDataActions(deps: DataDeps): DataActions {
  const now = deps.now ?? (() => new Date());
  const tz = deps.timeZone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone);

  const threads = () => deps.listThreads?.() ?? Promise.resolve([]);

  async function backup(auto: boolean) {
    const at = now();
    const json = toJson(await deps.listNotes(), at, await threads());
    return deps.writeBackup(backupName(at, tz(), auto), json, auto);
  }

  return {
    async exportNotes(format) {
      const at = now();
      const notes = await deps.listNotes();
      const contents = format === "json" ? toJson(notes, at, await threads()) : toCsv(notes);
      return deps.saveExport(exportName(format, at, tz()), contents);
    },
    async backupNow() {
      const path = await backup(false);
      if (path === null) throw new Error("The backup wasn't saved.");
      return path;
    },
    autoBackup: () => backup(true),
    async importText(text) {
      const { notes: incoming, threads: incomingThreads } = parseExportData(text);
      const existing = new Set((await deps.listNotes()).map((n) => n.id));
      const fresh = incoming.filter((n) => !existing.has(n.id));
      const added = await deps.importNotes(fresh);
      if (incomingThreads.length > 0) await deps.importThreads?.(incomingThreads);
      deps.onImported?.(fresh);
      return { added, skipped: incoming.length - fresh.length };
    },
  };
}
