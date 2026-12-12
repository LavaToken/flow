import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqlDriver } from "../db/driver";

const MIGRATIONS_DIR = join(import.meta.dirname, "../../src-tauri/migrations");

/** Applies the same SQL files the app ships, in filename order. */
export function applyMigrations(db: Database.Database): void {
  for (const file of readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
}

/** A fresh, migrated, in-memory database behind the production SqlDriver interface. */
export function createTestDriver(): { driver: SqlDriver; raw: Database.Database } {
  const raw = new Database(":memory:");
  applyMigrations(raw);
  const driver: SqlDriver = {
    async execute(sql, params = []) {
      raw.prepare(sql).run(...params);
    },
    async select<T>(sql: string, params: (string | number | null)[] = []) {
      return raw.prepare(sql).all(...params) as T[];
    },
  };
  return { driver, raw };
}
