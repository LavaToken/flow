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

/**
 * Takes the date the note was parsed with (`dateText`, as chrono matched it in
 * the raw note) back out of an LLM title, along with words like "at" or "by"
 * that lead into it. Models told to keep the whole task tend to keep its date
 * too; the due date is shown on its own, so the title shouldn't repeat it.
 * Returns the title unchanged if nothing would be left.
 */
export function stripDateFromTitle(title: string, dateText: string | null | undefined): string {
  if (!dateText) return title;
  const dateWords = new Set(
    dateText
      .split(/\s+/)
      .map(bare)
      .filter((w) => w && !CONNECTORS.has(w)),
  );
  if (dateWords.size === 0) return title;

  const words = title.split(/\s+/).filter(Boolean);
  const isDate = words.map((w) => dateWords.has(bare(w)));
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
