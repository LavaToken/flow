import { useEffect, useRef, useState } from "react";
import type { BackupInfo } from "../data/bridge";

export interface DataSettingsProps {
  exportNotes: (format: "json" | "csv") => Promise<string>;
  backupNow: () => Promise<string>;
  backupInfo: () => Promise<BackupInfo>;
  openBackups: () => Promise<void>;
  /** Adds the notes in a JSON export or backup; existing ones are kept. */
  importText: (text: string) => Promise<{ added: number; skipped: number }>;
  /** Shows a saved file in the file manager. */
  reveal: (path: string) => Promise<void>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Export (JSON or CSV, to Downloads), backups (one a day at launch, the last
 * few kept; Back up now), and import from a JSON export or backup, which only
 * adds notes and never changes ones already here.
 */
export function DataSettings({
  exportNotes,
  backupNow,
  backupInfo,
  openBackups,
  importText,
  reveal,
}: DataSettingsProps) {
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [saved, setSaved] = useState<{ text: string; path: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    backupInfo().then(setInfo, (err: unknown) => {
      console.warn("flow: could not read backups", err);
    });
  }, [backupInfo]);

  async function run(action: () => Promise<{ text: string; path: string | null }>) {
    setError(null);
    setSaved(null);
    setBusy(true);
    try {
      setSaved(await action());
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const exportAs = (format: "json" | "csv") =>
    void run(async () => {
      const path = await exportNotes(format);
      return { text: `Saved ${fileName(path)} to Downloads.`, path };
    });

  const backup = () =>
    void run(async () => {
      const path = await backupNow();
      setInfo(await backupInfo());
      return { text: "Backed up.", path };
    });

  async function onFile(file: File | undefined) {
    if (!file) return;
    await run(async () => {
      const { added, skipped } = await importText(await file.text());
      const kept = skipped > 0 ? ` Skipped ${plural(skipped, "note")} you already have.` : "";
      return { text: `Added ${plural(added, "note")}.${kept}`, path: null };
    });
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <section className="settings-group" aria-labelledby="settings-data">
      <h2 id="settings-data">Your notes</h2>
      <div className="settings-card">
        <div className="settings-field settings-row">
          <span>Export</span>
          <span className="settings-controls">
            <button type="button" disabled={busy} onClick={() => exportAs("json")}>
              JSON
            </button>
            <button type="button" disabled={busy} onClick={() => exportAs("csv")}>
              CSV
            </button>
          </span>
        </div>
        <div className="settings-field settings-toggle">
          <span>
            Backups
            <small>
              {info === null || info.count === 0
                ? "One a day when flow opens; the last 7 are kept"
                : `${plural(info.count, "backup")}, one a day when flow opens`}
            </small>
          </span>
          <span className="settings-controls">
            <button type="button" disabled={busy} onClick={backup}>
              Back up now
            </button>
            <button
              type="button"
              className="settings-link"
              onClick={() => void openBackups().catch((err: unknown) => setError(message(err)))}
            >
              Show
            </button>
          </span>
        </div>
        <div className="settings-field settings-toggle">
          <span>
            Import
            <small>From a JSON export or backup. Adds notes, never changes yours.</small>
          </span>
          <span className="settings-controls">
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
              Choose file…
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              aria-label="Import file"
              hidden
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
          </span>
        </div>
        {saved && (
          <p className="settings-note" role="status">
            {saved.text}
            {saved.path && (
              <>
                {" "}
                <button
                  type="button"
                  className="settings-link"
                  onClick={() => {
                    const { path } = saved;
                    if (path) void reveal(path).catch((err: unknown) => setError(message(err)));
                  }}
                >
                  Show in Finder
                </button>
              </>
            )}
          </p>
        )}
        {error && (
          <p className="settings-note settings-warning" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
