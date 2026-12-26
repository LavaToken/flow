import { extractDue } from "../llm/dates";
import type { Block } from "./blocks";

/**
 * Checkboxes that become reminders: "[ ] send deck Friday" in a thread is
 * worth a reminder of its own, linked back to the thread; "[ ] bring laptop"
 * stays a plain checklist item. Pure (the clock and zone are passed in).
 */

/** Whether `b` should become its own reminder: an unlinked, unticked checkbox that names a date. */
export function wantsReminder(b: Block, now: Date, tz: string): boolean {
  if (b.kind !== "check" || b.link !== null || b.checked) return false;
  const text = b.text.trim();
  if (text.length < 3) return false;
  try {
    return extractDue(text, now, tz).due !== null;
  } catch {
    return false;
  }
}

/**
 * Whether a checkbox shows as ticked: a linked one follows its reminder (ticked
 * in the list, ticked here); a reminder that is gone (purged from the archive)
 * leaves the stored state.
 */
export function isChecked(b: Block, statusOf: (id: string) => "open" | "done" | null): boolean {
  if (b.kind !== "check") return false;
  if (b.link === null) return b.checked;
  return (statusOf(b.link) ?? (b.checked ? "done" : "open")) === "done";
}

/** `blocks` with each linked checkbox's stored state brought in line with its reminder. */
export function reconcileLinks(
  blocks: readonly Block[],
  statusOf: (id: string) => "open" | "done" | null,
): Block[] {
  return blocks.map((b) => {
    if (b.kind !== "check" || b.link === null) return b;
    const checked = isChecked(b, statusOf);
    return checked === b.checked ? b : { ...b, checked };
  });
}
