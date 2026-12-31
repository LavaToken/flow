//! Database wiring. Queries live in the TypeScript storage layer (`src/db`);
//! Rust only owns the connection URL and the ordered list of migrations.

use tauri_plugin_sql::{Migration, MigrationKind};

/// Connection string shared with the frontend (`src/db/tauriDriver.ts`).
/// Relative paths resolve inside the app's config directory.
pub const DB_URL: &str = "sqlite:flow.db";

/// Every migration, in order. Never edit a migration that has shipped: add a new one.
pub fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "create_notes",
            sql: include_str!("../migrations/0001_create_notes.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "add_done_at",
            sql: include_str!("../migrations/0002_add_done_at.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "add_urgency",
            sql: include_str!("../migrations/0003_add_urgency.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "add_recurrence",
            sql: include_str!("../migrations/0004_add_recurrence.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "add_snoozed_until",
            sql: include_str!("../migrations/0005_add_snoozed_until.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "create_threads",
            sql: include_str!("../migrations/0006_create_threads.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "reminder_time",
            sql: include_str!("../migrations/0007_reminder_time.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    #[test]
    fn versions_are_sequential_from_one() {
        let versions: Vec<i64> = migrations().iter().map(|m| m.version).collect();
        let expected: Vec<i64> = (1..=versions.len() as i64).collect();
        assert_eq!(versions, expected);
    }

    #[test]
    fn every_sql_file_is_registered() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let files = fs::read_dir(dir)
            .expect("migrations dir exists")
            .filter_map(Result::ok)
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "sql"))
            .count();
        assert_eq!(files, migrations().len());
    }
}
