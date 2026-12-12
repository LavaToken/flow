import type { Domain, DueConfidence } from "./note";

/**
 * Output of the enrichment pass. Dates come from chrono-node; title and
 * domain come from the LLM. Implemented in Milestones 3 and 4.
 */
export interface ParsedNote {
  title: string;
  domain: Domain;
  due: string | null;
  due_confidence: DueConfidence;
}

/** The single seam every LLM backend plugs into. */
export interface NoteParser {
  parseNote(text: string, now: Date, tz: string): Promise<ParsedNote>;
}
