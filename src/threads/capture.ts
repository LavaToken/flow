import type { Note } from "../domain/note";
import { block, parseBody, serializeBlocks } from "./blocks";

/**
 * Capture feeding threads: "for Sam meeting: ask about budget" typed in the
 * capture bar adds "ask about budget" to the thread of the one open reminder
 * that matches "Sam meeting". Anything else is saved as a note as usual. Pure.
 */

export interface ThreadCapture {
  /** Words naming the reminder ("Sam meeting"). */
  target: string;
  /** The line to add. */
  text: string;
}

/** "for <target>: <text>" (also "re <target>: …"), or null. */
export function parseThreadCapture(input: string): ThreadCapture | null {
  const lead = /^\s*(?:for|re)\s+(?:the\s+|my\s+)?/i.exec(input);
  if (!lead) return null;
  const rest = input.slice(lead[0].length);
  // The first colon that ends a name: not the one in "6:30" or "https://".
  const colon = [...rest.matchAll(/:/g)].find(({ index }) => {
    const time = /\d$/.test(rest.slice(0, index)) && /^\d/.test(rest.slice(index + 1));
    return !time && !rest.startsWith("//", index + 1);
  });
  if (!colon || colon.index > 60) return null;
  const target = rest.slice(0, colon.index).trim();
  const text = rest.slice(colon.index + 1).trim();
  if (target.length < 2) return null;
  if (target === "" || text === "") return null;
  return { target, text };
}

const STOP = new Set(["the", "a", "an", "my", "with", "w", "to", "for", "and", "of", "on", "at"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}:]+/u)
    .filter((w) => w !== "" && !STOP.has(w));
}

/**
 * The one open note whose title or text has every word of `target` (a word
 * matches a word that starts with it: "mtg" doesn't, "meet" does). Null when
 * none or several match, so a capture is never filed in the wrong place.
 */
export function matchThreadTarget(notes: readonly Note[], target: string): Note | null {
  const wanted = words(target);
  if (wanted.length === 0) return null;
  const hits = notes.filter((n) => {
    if (n.status !== "open") return false;
    const have = words(`${n.title ?? ""} ${n.raw_text}`);
    return wanted.every((w) => have.some((h) => h.startsWith(w)));
  });
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/**
 * `body` with `text` added as a bullet: under "Questions" when it reads as a
 * question and there is such a heading, otherwise at the end. An empty
 * placeholder bullet in that spot is filled instead of adding a new one.
 */
export function appendBullet(body: string, text: string): string {
  const parsed = parseBody(body);
  // An empty body parses as one blank line: start from nothing instead.
  const blocks = parsed.length === 1 && parsed[0]?.text === "" ? [] : parsed;
  const question = /\?\s*$|^(ask|check|confirm|find out)\b/i.test(text);
  let at = blocks.length;
  if (question) {
    const heading = blocks.findIndex((b) => b.kind === "heading" && /question/i.test(b.text));
    if (heading >= 0) {
      at = heading + 1;
      while (at < blocks.length && blocks[at]?.kind !== "heading") at += 1;
    }
  }
  // Fill an empty bullet just above the insertion point (a template placeholder).
  const before = blocks[at - 1];
  if (before && before.kind === "bullet" && before.text.trim() === "") {
    blocks[at - 1] = { ...before, text };
  } else {
    blocks.splice(at, 0, block("bullet", text));
  }
  return serializeBlocks(blocks);
}
