-- Threads: a notes page behind one reminder (meeting prep, questions, notes).
-- One per note (note_id is the key). The body is markdown: headings, bullets and
-- checkboxes. Removed with its note by the storage layer (src/db/notes.ts).
CREATE TABLE IF NOT EXISTS threads (
    note_id     TEXT PRIMARY KEY NOT NULL,
    body        TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    -- When the "Add notes?" prompt after the event was acted on; NULL until then.
    prompted_at TEXT
);
