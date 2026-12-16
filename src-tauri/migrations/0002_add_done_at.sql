-- When a note was marked done. Done notes live in the archive and are deleted
-- 30 days after this time. Notes already done when this ships start their 30 days now.
ALTER TABLE notes ADD COLUMN done_at TEXT;

UPDATE notes
SET done_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'done';

CREATE INDEX IF NOT EXISTS idx_notes_done_at ON notes (done_at);
