import type { Domain, DueConfidence, Recurrence } from "./note";

/**
 * What a note's text says about time, read without the LLM (see src/llm/when.ts).
 */
export interface When {
  /** UTC ISO 8601 instant, or null. */
  due: string | null;
  due_confidence: DueConfidence;
  /** From plain phrases ("every monday", "daily"); see src/domain/recurrence.ts. */
  recurrence: Recurrence | null;
  /** Minutes before `due` to remind ("30 minutes before"); negative is after, null at the due time. */
  remind_before: number | null;
}

/**
 * Structured fields extracted from a note. Dates come from chrono-node and the
 * repeat rule from fixed phrases; title and domain come from the LLM. Implemented in `src/llm`.
 */
export interface ParsedNote extends When {
  title: string;
  domain: Domain;
}

export type ParseFailureReason =
  /** `tz` is not a valid IANA time zone. */
  | "invalid_input"
  /** The endpoint could not be reached, timed out, or returned an HTTP error. */
  | "provider_error"
  /** The model's reply was not valid JSON for the schema, even after one retry. */
  | "invalid_output";

export type ParseResult =
  | { ok: true; note: ParsedNote }
  | { ok: false; reason: ParseFailureReason; message: string; attempts: number };

/**
 * `parse_note(text, now, tz) -> ParsedNote`. Never throws: on failure it
 * returns `{ ok: false }` so the caller can leave the note as raw text.
 */
export type ParseNote = (text: string, now: Date, tz: string) => Promise<ParseResult>;
