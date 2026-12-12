export type SqlValue = string | number | null;

/**
 * The only way code talks to SQLite. Production uses tauri-plugin-sql
 * (`tauriDriver.ts`); tests use an in-memory better-sqlite3 database.
 * Use `?` placeholders: both backends accept them.
 */
export interface SqlDriver {
  execute(sql: string, params?: SqlValue[]): Promise<void>;
  select<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
}
