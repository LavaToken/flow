/** Fields mirror the `notes` table one-to-one (see src-tauri/migrations). */

export const DOMAINS = ["school", "career", "personal", "other"] as const;
export type Domain = (typeof DOMAINS)[number];

export const DUE_CONFIDENCES = ["exact", "fuzzy", "none"] as const;
export type DueConfidence = (typeof DUE_CONFIDENCES)[number];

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
}
