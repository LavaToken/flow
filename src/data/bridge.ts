import { invoke } from "@tauri-apps/api/core";

/** Backups in the app data folder (see src-tauri/src/backup.rs). */
export interface BackupInfo {
  count: number;
  /** The newest backup's file name. */
  latest: string | null;
}

/** Saves a backup. With `auto`, skips it if that day has one. Resolves to its path, or null. */
export function writeBackup(name: string, contents: string, auto: boolean): Promise<string | null> {
  return invoke<string | null>("write_backup", { name, contents, auto });
}

export function backupInfo(): Promise<BackupInfo> {
  return invoke<BackupInfo>("backup_info");
}

/** Saves an export to Downloads (never over a file). Resolves to its path. */
export function saveExport(name: string, contents: string): Promise<string> {
  return invoke<string>("save_export", { name, contents });
}

/** Shows an export or backup in the file manager. */
export function revealPath(path: string): Promise<void> {
  return invoke("reveal_path", { path });
}

export function openBackups(): Promise<void> {
  return invoke("open_backups");
}
