-- Early reminders, late reminders, and repeats that keep their day. Only adds
-- columns: no text, date or thread of an existing note changes.

-- Minutes before the due time that the reminder comes ("30 minutes before" = 30;
-- negative is after it). NULL reminds at the due time.
ALTER TABLE notes ADD COLUMN remind_before INTEGER;
-- When the due or reminder time was last set by hand; NULL means when the note was
-- made. A reminder time already past by then is not a missed one.
ALTER TABLE notes ADD COLUMN armed_at TEXT;
-- When a reminder for this note last went out. A due time later than this one that
-- has passed (the Mac slept through it) is still delivered.
ALTER TABLE notes ADD COLUMN reminded_at TEXT;
-- The day of the month a monthly or yearly note belongs on, so the 31st comes back
-- after a short month. NULL: the day of its due date.
ALTER TABLE notes ADD COLUMN recurrence_day INTEGER CHECK (recurrence_day BETWEEN 1 AND 31);
-- The note this one was copied from when a repeating note was ticked.
ALTER TABLE notes ADD COLUMN repeat_of TEXT;
-- Which derived fields the user settled (enrichment leaves them alone, even when
-- they were cleared): 1 due, 2 repeat, 4 reminder time; added together.
ALTER TABLE notes ADD COLUMN edited INTEGER NOT NULL DEFAULT 0;

-- Nothing that came due before this update goes off again.
UPDATE notes
SET reminded_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE due <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
   OR snoozed_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

-- Before now only the user could set these on a note that wasn't sorted yet.
UPDATE notes
SET edited = (CASE WHEN due IS NOT NULL THEN 1 ELSE 0 END)
           + (CASE WHEN recurrence IS NOT NULL THEN 2 ELSE 0 END)
WHERE enrichment_status != 'done';
