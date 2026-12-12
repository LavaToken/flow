-- Notes table. The raw text is the source of truth; every other field is
-- derived later (dates by chrono-node, title/domain by the LLM) and may stay null.
CREATE TABLE IF NOT EXISTS notes (
    id                TEXT PRIMARY KEY NOT NULL,
    raw_text          TEXT NOT NULL CHECK (length(trim(raw_text)) > 0),
    title             TEXT,
    domain            TEXT CHECK (domain IN ('school', 'career', 'personal', 'other')),
    due               TEXT,
    due_confidence    TEXT NOT NULL DEFAULT 'none'
                      CHECK (due_confidence IN ('exact', 'fuzzy', 'none')),
    status            TEXT NOT NULL DEFAULT 'open'
                      CHECK (status IN ('open', 'done')),
    enrichment_status TEXT NOT NULL DEFAULT 'pending'
                      CHECK (enrichment_status IN ('pending', 'done', 'failed')),
    created_at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notes_created_at ON notes (created_at);
CREATE INDEX IF NOT EXISTS idx_notes_enrichment_status ON notes (enrichment_status);
