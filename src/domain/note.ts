/** Fields mirror the `notes` table one-to-one (see src-tauri/migrations). */

export const DOMAINS = ["school", "career", "personal", "other"] as const;
export type Domain = (typeof DOMAINS)[number];

export const DUE_CONFIDENCES = ["exact", "fuzzy", "none"] as const;
export type DueConfidence = (typeof DUE_CONFIDENCES)[number];

/** How urgent the user says a note is. Set only by the user (never by enrichment). */
export const URGENCIES = [1, 2, 3] as const;
export type Urgency = (typeof URGENCIES)[number];
export const URGENCY_LABELS: Record<Urgency, string> = { 1: "Low", 2: "Medium", 3: "High" };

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
}

/** Archived (done) notes are deleted this many days after they were marked done. */
export const ARCHIVE_DAYS = 30;
