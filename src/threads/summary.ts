import type { Note } from "../domain/note";
import type { Thread } from "../domain/thread";
import { hasContent, linkedIds, parseBody } from "./blocks";
import { isEvent } from "./templates";

/** What a thread shows outside its page: previews, counts, prompts. Pure. */

/** The first `count` bullet or checkbox lines with text (open checkboxes only). */
export function previewLines(body: string, count = 3): string[] {
  return parseBody(body)
    .filter(
      (b) =>
        (b.kind === "bullet" || (b.kind === "check" && !b.checked) || b.kind === "text") &&
        b.text.trim() !== "",
    )
    .slice(0, count)
    .map((b) => b.text.trim());
}

/** Open and total checkboxes. */
export function checkCounts(body: string): { open: number; total: number } {
  const checks = parseBody(body).filter((b) => b.kind === "check" && b.text.trim() !== "");
  return { open: checks.filter((b) => !b.checked).length, total: checks.length };
}

/** Threads by note id, empty ones left out. */
export function threadsByNote(threads: readonly Thread[]): Map<string, Thread> {
  return new Map(threads.filter((t) => hasContent(t.body)).map((t) => [t.note_id, t]));
}

/** Reminder id → the note whose thread it came from (a checkbox that became a reminder). */
export function linkParents(threads: readonly Thread[]): Map<string, string> {
  const parents = new Map<string, string>();
  for (const t of threads) for (const id of linkedIds(t.body)) parents.set(id, t.note_id);
  return parents;
}

/** How long after a timed event the "Add notes?" prompt stays up. */
export const PROMPT_HOURS = 48;

/**
 * Whether to offer "Add notes?" on `note` at `now`: a meeting or interview (or
 * any reminder with a thread) whose set time passed within PROMPT_HOURS, not
 * already prompted. Asked once: acting on it or dismissing it sets prompted_at.
 */
export function shouldPromptNotes(note: Note, thread: Thread | undefined, now: Date): boolean {
  if (note.due === null || note.due_confidence !== "exact") return false;
  if (thread?.prompted_at) return false;
  if (!isEvent(note) && !hasContent(thread?.body)) return false;
  const at = Date.parse(note.due);
  if (Number.isNaN(at)) return false;
  const since = now.getTime() - at;
  return since > 0 && since < PROMPT_HOURS * 60 * 60 * 1000;
}
