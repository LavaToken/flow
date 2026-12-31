/** Fields mirror the `notes` table one-to-one (see src-tauri/migrations). */

export const DOMAINS = ["school", "career", "personal", "other"] as const;
export type Domain = (typeof DOMAINS)[number];

export const DUE_CONFIDENCES = ["exact", "fuzzy", "none"] as const;
export type DueConfidence = (typeof DUE_CONFIDENCES)[number];

/** How urgent the user says a note is. Set only by the user (never by enrichment). */
export const URGENCIES = [1, 2, 3] as const;
export type Urgency = (typeof URGENCIES)[number];
export const URGENCY_LABELS: Record<Urgency, string> = { 1: "Low", 2: "Medium", 3: "High" };

/** How a note repeats, counted from its due date. Null for a one-off note. */
export const RECURRENCES = ["daily", "weekdays", "weekly", "monthly", "yearly"] as const;
export type Recurrence = (typeof RECURRENCES)[number];
export const RECURRENCE_LABELS: Record<Recurrence, string> = {
  daily: "Every day",
  weekdays: "Every weekday",
  weekly: "Every week",
  monthly: "Every month",
  yearly: "Every year",
};

export type NoteStatus = "open" | "done";
export type EnrichmentStatus = "pending" | "done" | "failed";

export interface Note {
  id: string;
  /** What the user typed, trimmed. Never modified after insert. */
  raw_text: string;
  title: string | null;
  domain: Domain | null;
  /** ISO 8601 timestamp, or null when the note has no due time. */
  due: string | null;
  due_confidence: DueConfidence;
  status: NoteStatus;
  enrichment_status: EnrichmentStatus;
  /** ISO 8601 timestamp (UTC). */
  created_at: string;
  /** When the note was marked done (ISO 8601, UTC); null while open. Done notes are archived. */
  done_at: string | null;
  /** Null until the user picks one. */
  urgency: Urgency | null;
  /** Null for a one-off note. Ticking a repeating note archives it and adds the next one. */
  recurrence: Recurrence | null;
  /** ISO 8601 (UTC): the reminder comes back then. Null when not snoozed. */
  snoozed_until: string | null;
  /** Minutes before `due` that the reminder comes (negative: after it). Null: at the due time. */
  remind_before: number | null;
  /** ISO 8601 (UTC): when due or remind_before was last set by hand. Null: `created_at`. */
  armed_at: string | null;
  /** ISO 8601 (UTC): when a reminder for this note last went out. */
  reminded_at: string | null;
  /** Day of the month a monthly or yearly note belongs on. Null: the day of `due`. */
  recurrence_day: number | null;
  /** The repeating note this one was copied from when that one was ticked. */
  repeat_of: string | null;
  /** The fields the user settled, as a sum of `EDITED` bits. Enrichment leaves those alone. */
  edited: number;
}

/** Bits of `Note.edited`. */
export const EDITED = { due: 1, recurrence: 2, remind: 4 } as const;

/** The fields every new note starts with; the rest come from what was typed. */
export const BLANK_NOTE = {
  title: null,
  domain: null,
  due: null,
  due_confidence: "none",
  status: "open",
  enrichment_status: "pending",
  done_at: null,
  urgency: null,
  recurrence: null,
  snoozed_until: null,
  remind_before: null,
  armed_at: null,
  reminded_at: null,
  recurrence_day: null,
  repeat_of: null,
  edited: 0,
} as const satisfies Omit<Note, "id" | "raw_text" | "created_at">;

/** Archived (done) notes are deleted this many days after they were marked done. */
export const ARCHIVE_DAYS = 30;
