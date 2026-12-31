/**
 * Words that look like a date or time but aren't one: "chapters 3 to 5", "3/4
 * inch", "sun cream", "the SAT exam", "Friday Night Lights". Pure.
 */

const NUMBERED =
  "chapters?|chs?|pages?|pgs?|pp|sections?|sec|problems?|probs?|questions?|exercises?|units?|lectures?|lec|lessons?|parts?|steps?|levels?|lvl|rows?|rooms?|rm|seats?|gates?|tables?|psets?|hw|homework|assignments?|labs?|quiz(?:zes)?|episodes?|eps?|seasons?|volumes?|vol|versions?|items?|weeks?|days?|slides?|figures?|fig|verses?|scenes?|acts?|numbers?|no\\.|aisles?|exits?|floors?|platforms?|tracks?|terminals?|routes?|bus|line|size|apt|suite|building|bldg|grades?|class(?=\\s+\\d+[a-z]?\\b)";

/** What makes a number a time or a date after all: "3pm", "10-11am", "9 to noon", "1/15". */
const CLOCK =
  "(?!:\\d|\\/\\d)(?!\\s*(?:[ap]\\.?m\\b|o['’]?clock))(?!\\s*(?:-|–|to|till?|until)\\s*(?:noon|midnight|\\d{1,2}(?::\\d\\d|\\s*[ap]\\.?m\\b)))";

const HARDWARE = "bolts?|screws?|nuts?|drill|plywood|pipe|wood|board|nails?|bits?|hole";
/** "1/4 in" is inches only where no place can follow; "1/4 in SF" is a date. */
const MEASURE = `inch(?:es)?\\b|in\\b(?=\\s*(?:$|[,.;)]|(?:${HARDWARE}|thick|wide|long|deep)\\b))|"|”|″|cups?\\b|tsp|tbsp|teaspoons?|tablespoons?|lbs?\\b|oz\\b|ounces?|pounds?|miles?\\b|mi\\b|gallons?|quarts?|pints?|off\\b|price\\b(?!\\s+check)|size\\b|scale\\b|of\\b|full\\b|empty\\b|(?:${HARDWARE})\\b|turn\\b(?!\\s+in\\b)`;
/** Fractions people write; "1/15" and "1/20" are dates whatever follows. */
const FRACTION = "(?:1\\/2|[12]\\/3|[13]\\/4|[1357]\\/8|\\d{1,2}\\/(?:16|32|64))";

const PATTERNS: readonly RegExp[] = [
  // "chapters 3 to 5", "pset 6", "room 5", but not "lab 3pm", "class 10-11am",
  // "homework 6:30" or "quiz 1/15".
  new RegExp(
    `\\b(?:${NUMBERED})\\s*#?\\d+(?:\\.\\d+)?\\b${CLOCK}(?:\\s*(?:-|–|to|through|thru|and|&|,)\\s*\\d+\\b${CLOCK})*`,
    "gi",
  ),
  new RegExp(`\\b(?:\\d+\\s+)?${FRACTION}(?=\\s*-?\\s*(?:${MEASURE}))`, "gi"),
  /\b24\/7\b|\b50\/50\b/g,
  /\bthe\s+sun\b|\bsun(?=[\s-]*(?:cream|screen|block|glasses|hats?|burn|flowers?|tan|dress|lotion|roof|shade|lamp|protection|rise|set|light|dried|exposure|bear|salutations?)\b)/gi,
  /\bsat(?=\s+(?:exams?|tests?(?!\s+drive)|prep|scores?|practice\s+(?:tests?|exams?))\b)/gi,
  /\b(?:take|taking|retake|ace|study(?:ing)? for|register for|sign up for)\s+the\s+sat\b/gi,
  /\b(?:friday night lights|saturday night live|(?:monday|thursday|sunday) night football|black friday|cyber monday|good friday|ash wednesday|super tuesday|fat tuesday|freaky friday|tgi fridays?|monday\.com|sunday times|midnight (?:snacks?|oil))\b/gi,
  /\b(?:watch|see|stream)\s+the day after tomorrow\b/gi,
];

/** Only the exam when the note names another day: "sat math tutoring 4pm" is on Saturday. */
const MAYBE_EXAM = [
  /\bsat(?=\s+(?:practice\s+(?:questions?|book)|math|reading|writing|tutor(?:ing)?|words?|vocab|registration|results?)\b)/gi,
  /\b(?:take|taking|retake|ace|study(?:ing)? for|register for|sign up for)\s+sat\b/gi,
];

const OTHER_DAY =
  /\b(?:(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri)(?:day)?|saturday|today|tonight|tomorrow|tmrw?|next (?:week|month)|\d{1,2}\/\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+\d)\b/i;

export interface MaskedText {
  /** `text` with every false date overwritten (same length, so positions still match). */
  text: string;
  /** The phrases covered, as written. */
  phrases: string[];
}

export function maskFalseDates(text: string): MaskedText {
  const phrases: string[] = [];
  let out = text;
  const cover = (pattern: RegExp) => {
    out = out.replace(pattern, (match) => {
      phrases.push(match);
      return "_".repeat(match.length);
    });
  };
  PATTERNS.forEach(cover);
  if (OTHER_DAY.test(out)) MAYBE_EXAM.forEach(cover);
  // "SAT" in capitals is the exam when the note names another day ("SAT friday") or
  // says "the SAT". Otherwise it is a day, like "dinner SAT 7pm".
  if (/[a-z]/.test(text)) {
    cover(OTHER_DAY.test(out) ? /\bSAT\b/g : /\bthe SAT\b/g);
  }
  return { text: out, phrases };
}
