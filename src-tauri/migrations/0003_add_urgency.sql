-- How urgent the user says a note is: 1 (low), 2 (medium) or 3 (high). NULL when
-- they haven't said. Set only by the user; enrichment never touches it.
ALTER TABLE notes ADD COLUMN urgency INTEGER CHECK (urgency IN (1, 2, 3));
