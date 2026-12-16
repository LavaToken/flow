-- How a note repeats, counted from its due date: daily, weekdays (Mon–Fri),
-- weekly, monthly or yearly. NULL for a one-off note. Ticking a repeating note
-- archives it and adds the next one, which carries the rule on.
ALTER TABLE notes ADD COLUMN recurrence TEXT
    CHECK (recurrence IN ('daily', 'weekdays', 'weekly', 'monthly', 'yearly'));
