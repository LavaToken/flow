import { stripRecurrenceFromTitle } from "../domain/recurrence";
import type { When } from "../domain/parser";
import { readWhen, type WhenReading } from "./dates";

/**
 * Words that only link a date to the rest of a sentence ("call Chris *at* 3",
 * "due fri"). Dropped with the date they introduce.
 */
const CONNECTORS = new Set([
  "at",
  "on",
  "by",
  "before",
  "due",
  "next",
  "this",
  "until",
  "around",
  "@",
]);

const bare = (word: string) =>
  word.toLowerCase().replace(/^[^\p{L}\p{N}@:]+|[^\p{L}\p{N}:]+$/gu, "");
const isNumber = (word: string) => /^\d+$/.test(word);

/** The positions in `words` covered by one of the `keep` phrases. */
function keptWords(words: readonly string[], keep: readonly string[]): Set<number> {
  const safe = new Set<number>();
  const plain = words.map(bare);
  for (const phrase of keep) {
    const wanted = phrase.split(/\s+/).map(bare).filter(Boolean);
    if (wanted.length === 0) continue;
    for (let i = 0; i + wanted.length <= plain.length; i++) {
      if (wanted.every((w, k) => plain[i + k] === w)) wanted.forEach((_, k) => safe.add(i + k));
    }
  }
  return safe;
}

/**
 * Takes the date the note was parsed with (`dateText`, as chrono matched it in
 * the raw note) back out of an LLM title, along with words like "at" or "by"
 * that lead into it. Models told to keep the whole task tend to keep its date
 * too; the due date is shown on its own, so the title shouldn't repeat it.
 * `keep` holds phrases that only look like dates ("Friday Night Lights"): their
 * words stay. Returns the title unchanged if nothing would be left.
 */
export function stripDateFromTitle(
  title: string,
  dateText: string | null | undefined,
  keep: readonly string[] = [],
): string {
  if (!dateText) return title;
  const dateWords = new Set(
    dateText
      .split(/\s+/)
      .map(bare)
      .filter((w) => w && !CONNECTORS.has(w)),
  );
  if (dateWords.size === 0) return title;

  const words = title.split(/\s+/).filter(Boolean);
  const safe = keptWords(words, keep);
  const isDate = words.map((w, k) => !safe.has(k) && dateWords.has(bare(w)));
  const drop = words.map(() => false);

  // Each run of date words and connectors goes, if it holds a date word. A run
  // that opens with a bare number ("pset 6 by sunday") keeps that number,
  // unless a connector leads into it ("at 6").
  let i = 0;
  while (i < words.length) {
    const inRun = (k: number) => isDate[k] === true || CONNECTORS.has(bare(words[k] ?? ""));
    if (!inRun(i)) {
      i++;
      continue;
    }
    let end = i;
    while (end < words.length && inRun(end)) end++;
    let start = i;
    while (start < end && isDate[start] && isNumber(bare(words[start] ?? ""))) start++;
    if (isDate.slice(start, end).some(Boolean)) {
      for (let k = start; k < end; k++) drop[k] = true;
    }
    i = end;
  }

  const kept = words
    .filter((_, k) => !drop[k])
    .join(" ")
    .replace(/[\s,;:–—-]+$/u, "");
  return kept.length > 0 ? kept : title;
}

/**
 * A title made from the note alone, for when no model writes one: the date, the
 * repeat rule and the "remind me…" phrase taken out, first letter capitalized.
 */
export function plainTitle(
  reading: Pick<WhenReading, "task_text" | "matched_text" | "keep">,
): string {
  const title = stripDateFromTitle(
    stripRecurrenceFromTitle(reading.task_text.trim().replace(/\s+/g, " ")),
    reading.matched_text,
    reading.keep,
  );
  const task = title
    .replace(/^(?:please\s+)?remind me\s+(?:to|about)\s+(?=\S)/i, "")
    .replace(/^to\s+(?=\S)/i, "")
    .replace(/(\S)\s+(?:to|in|from|at|on|by|the)$/i, "$1");
  return task.charAt(0).toUpperCase() + task.slice(1);
}

/** `readWhen` with a title made from the text alone (see `ReadText` in src/notes/service.ts). */
export function readText(text: string, now: Date, tz: string): When & { title: string } {
  const reading = readWhen(text, now, tz);
  return { ...reading, title: plainTitle(reading) };
}
