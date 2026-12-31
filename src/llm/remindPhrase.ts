/**
 * Asking for an early reminder in words: "remind me 30 minutes in advance",
 * "remind me the day before", "…, remind me at 7am". Finds the phrase; working
 * out the instant is up to dates.ts. Pure.
 */

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  "forty five": 45,
  "forty-five": 45,
  sixty: 60,
  "half an": 0.5,
  "half a": 0.5,
  half: 0.5,
  "a couple": 2,
  "a couple of": 2,
  "a few": 3,
};
const NUMBER = `\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS)
  .sort((a, b) => b.length - a.length)
  .join("|")}`;
const UNIT = "minutes?|mins?|m|hours?|hrs?|hr|h|days?|weeks?|wks?";
const AMOUNT = `(${NUMBER})[\\s-]*(${UNIT})(\\s+and\\s+a\\s+half)?`;
/** "remind me", "set a reminder", "and alert me". */
const LEAD =
  "(?:(?:and|then|please|also|but)\\s+)*(?:(?:set|with|add)\\s+(?:a\\s+|an\\s+)?)?(?:remind(?:er)?|alert|notify|ping|nudge|warn)(?:\\s+(?:me|us))?(?:\\s+(?:about\\s+(?:it|this)|for))?";
const EARLY =
  "(?:in\\s+advance|ahead(?:\\s+of\\s+(?:time|it))?|before\\s?hand|before(?:\\s+(?:it|then|that)(?:'s\\s+due)?)?|early|earlier|prior(?:\\s+to\\s+(?:it|that))?)";

const OFFSETS: readonly RegExp[] = [
  new RegExp(`\\b${LEAD}\\s+(?:at\\s+least\\s+)?${AMOUNT}\\s+${EARLY}\\b`, "i"),
  // Without "remind me" only an unmistakable phrase counts.
  new RegExp(`\\b(?:with\\s+(?:a\\s+|an\\s+)?)?${AMOUNT}\\s+(?:reminder|heads[\\s-]?up)\\b`, "i"),
];
const DAY_BEFORE = new RegExp(
  `\\b${LEAD}\\s+(?:on\\s+)?the\\s+(day|night|evening|morning|week)\\s+before(?:\\s?hand)?\\b`,
  "i",
);

export type RemindPhrase = { index: number; text: string } & (
  | { kind: "offset"; minutes: number }
  /** The day before the due day, at a part of it ("the night before"). */
  | { kind: "day-before"; part: "morning" | "evening" }
);

function minutesOf(amount: string, unit: string, half: boolean): number {
  const key = amount.toLowerCase().replace(/\s+/g, " ");
  const n = (NUMBER_WORDS[key] ?? Number(key)) + (half ? 0.5 : 0);
  const u = unit.toLowerCase();
  const each = u.startsWith("m") ? 1 : u.startsWith("h") ? 60 : u.startsWith("d") ? 1440 : 10_080;
  return Math.round(n * each);
}

/** The first "so long before" phrase in `text`, or null. */
export function findRemindPhrase(text: string): RemindPhrase | null {
  for (const pattern of OFFSETS) {
    const m = pattern.exec(text);
    if (!m) continue;
    const minutes = minutesOf(m[1] ?? "", m[2] ?? "", m[3] !== undefined);
    if (minutes > 0) return { kind: "offset", minutes, index: m.index, text: m[0] };
  }
  const m = DAY_BEFORE.exec(text);
  if (!m) return null;
  const at = { index: m.index, text: m[0] };
  switch ((m[1] ?? "").toLowerCase()) {
    case "day":
      return { ...at, kind: "offset", minutes: 1440 };
    case "week":
      return { ...at, kind: "offset", minutes: 10_080 };
    case "morning":
      return { ...at, kind: "day-before", part: "morning" };
    default:
      return { ...at, kind: "day-before", part: "evening" };
  }
}

const LEAD_INTO_TIME = new RegExp(`\\b${LEAD}\\s*:?\\s*(?:at|on|by|around|about|@)?\\s*$`, "i");

/**
 * Where "remind me" starts when it leads straight into the date at `index`
 * ("remind me at |7am"), or null.
 */
export function remindLeadBefore(text: string, index: number): number | null {
  return LEAD_INTO_TIME.exec(text.slice(0, index))?.index ?? null;
}

/** `text` with [start, end) cut out and the seam tidied ("…, " or a leading "to "). */
export function cutPhrase(text: string, start: number, end: number): string {
  const before = text.slice(0, start).replace(/[\s,;:–—-]+$/u, "");
  const after = text.slice(end).replace(/^[\s,;:.–—-]+/u, "");
  if (before === "") return after.replace(/^to\s+(?=\S)/i, "");
  return after === "" ? before : `${before} ${after}`;
}
