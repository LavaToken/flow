-- Snoozed until this instant (ISO 8601, UTC): the reminder comes back then and
-- the note sinks in the crop-out window until it does. NULL when not snoozed.
ALTER TABLE notes ADD COLUMN snoozed_until TEXT;
