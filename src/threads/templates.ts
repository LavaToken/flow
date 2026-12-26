import type { Note } from "../domain/note";

/**
 * What a new thread starts with, picked from the reminder's words so the page
 * is never blank. Rules, not the LLM: instant, offline and predictable. Pure.
 */

export type TemplateKind = "meeting" | "interview" | "study" | "trip" | "plain";

const RULES: readonly { kind: Exclude<TemplateKind, "plain">; pattern: RegExp }[] = [
  { kind: "interview", pattern: /\binterview/i },
  {
    kind: "meeting",
    pattern:
      /\b(meeting|meet|1:1|1-1|one[- ]on[- ]one|sync|standup|stand-up|call|catch ?up|coffee|lunch|dinner|chat|appointment|appt|demo|review|presentation|present|pitch)\b/i,
  },
  {
    kind: "study",
    pattern: /\b(exam|test|quiz|midterm|final|study|studying|homework|hw|essay|paper|lecture)\b/i,
  },
  { kind: "trip", pattern: /\b(trip|flight|fly|travel|vacation|pack|packing|hotel)\b/i },
];

const BODIES: Record<TemplateKind, string> = {
  meeting: "# Agenda\n-\n# Questions\n-\n# Notes\n-",
  interview: "# Research\n-\n# Questions to ask\n-\n# Notes\n-",
  study: "# Topics\n-\n# Practice\n- [ ] \n# Notes\n-",
  trip: "# Pack\n- [ ] \n# Plans\n-",
  plain: "-",
};

/** Which template fits `note` (its title, else what was typed). */
export function templateKind(note: Pick<Note, "title" | "raw_text">): TemplateKind {
  const text = `${note.title ?? ""} ${note.raw_text}`;
  return RULES.find((r) => r.pattern.test(text))?.kind ?? "plain";
}

/** The body a new thread for `note` starts with. */
export function templateFor(note: Pick<Note, "title" | "raw_text">): string {
  return BODIES[templateKind(note)];
}

/** Meetings and interviews: things that happen at a time, worth notes afterwards. */
export function isEvent(note: Pick<Note, "title" | "raw_text">): boolean {
  const kind = templateKind(note);
  return kind === "meeting" || kind === "interview";
}

/** The heading the "Add notes?" prompt jumps to, when the template has one. */
export const NOTES_HEADING = "Notes";
