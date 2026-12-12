import Database from "@tauri-apps/plugin-sql";
import type { SqlDriver } from "./driver";

/** Must match `DB_URL` in src-tauri/src/db.rs. */
export const DB_URL = "sqlite:flow.db";

let db: Promise<Database> | null = null;

function connection(): Promise<Database> {
  db ??= Database.load(DB_URL);
  return db;
}

export const tauriDriver: SqlDriver = {
  async execute(sql, params = []) {
    await (await connection()).execute(sql, params);
  },
  async select<T>(sql: string, params: unknown[] = []) {
    return (await connection()).select<T[]>(sql, params);
  },
};

/** Open the connection early so the first save doesn't pay for it. */
export function warmUp(): void {
  void connection();
}
