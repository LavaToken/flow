import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqlDriver } from "../db/driver";

const MIGRATIONS_DIR = join(import.meta.dirname, "../../src-tauri/migrations");

/**
 * Applies the same SQL files the app ships, in filename order, skipping those
 * already applied (tracked in `user_version`, like the app's migration table).
 * `upTo` stops after that migration number.
 */
export function applyMigrations(db: Database.Database, upTo = Infinity): void {
  const applied = db.pragma("user_version", { simple: true }) as number;
  for (const file of readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const version = Number.parseInt(file, 10);
    if (version <= applied || version > upTo) continue;
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    db.pragma(`user_version = ${version}`);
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
