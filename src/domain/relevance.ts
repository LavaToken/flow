import type { Note, Urgency } from "./note";
import { snoozedUntil } from "./snooze";

/**
 * How relevant a note is right now: the sum of independent terms, highest
 * first. Each term looks at one thing (the deadline, the urgency the user set,
 * …), so a new factor is a new term, not a rewrite. Pure: `now` is passed in.
 */
export interface RelevanceTerm {
  name: string;
  score: (note: Note, now: Date) => number;
}

const HOUR_MS = 60 * 60 * 1000;

/** Deadline pressure for a note due `hours` from now (negative: overdue). */
export function deadlineScore(hours: number): number {
  if (hours <= 0) return 100;
  // Halves every day: due in 1 h ≈ 87, in a day 45, in two days 22, in a week ≈ 0.7.
  return 90 * 0.5 ** (hours / 24);
}

/** Points for the urgency the user picked. Unset sits just above Low. */
export const URGENCY_POINTS: Record<Urgency | "unset", number> = {
  unset: 10,
  1: 0,
  2: 25,
  3: 45,
};

/** Points while a note is snoozed: enough to sink it below every awake note. */
export const SNOOZE_POINTS = -200;

/** The default terms: deadline, urgency, and snooze. */
export const RELEVANCE_TERMS: readonly RelevanceTerm[] = [
  {
    name: "deadline",
    score(note, now) {
      if (note.due === null || note.due_confidence === "none") return 0;
      const at = Date.parse(note.due);
      if (Number.isNaN(at)) return 0;
      // A day without a time ("due fri") is less pressing than a set time that day.
      const weight = note.due_confidence === "fuzzy" ? 0.85 : 1;
      return weight * deadlineScore((at - now.getTime()) / HOUR_MS);
    },
  },
  {
    name: "urgency",
    score: (note) => URGENCY_POINTS[note.urgency ?? "unset"],
  },
  {
    name: "snooze",
    score: (note, now) => (snoozedUntil(note, now) ? SNOOZE_POINTS : 0),
  },
];

export function relevance(
  note: Note,
  now: Date,
  terms: readonly RelevanceTerm[] = RELEVANCE_TERMS,
): number {
  return terms.reduce((sum, term) => sum + term.score(note, now), 0);
}

/**
 * The `limit` most relevant open notes, highest score first; ties go to the
 * sooner deadline, then the newest note.
 */
export function rankNotes(
  notes: readonly Note[],
  now: Date,
  limit = Infinity,
  terms: readonly RelevanceTerm[] = RELEVANCE_TERMS,
): Note[] {
  return notes
    .filter((n) => n.status === "open")
    .map((note) => ({ note, score: relevance(note, now, terms) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ad = a.note.due ?? "￿";
      const bd = b.note.due ?? "￿";
      if (ad !== bd) return ad < bd ? -1 : 1;
      return b.note.created_at.localeCompare(a.note.created_at);
    })
    .slice(0, limit)
    .map((entry) => entry.note);
}

/**
 * The next moment the ranking changes in a way worth redrawing for: the
 * soonest future due time (when it turns overdue) or snooze end among open
 * notes. Null when none is ahead.
 */
export function nextDueChange(notes: readonly Note[], now: Date): Date | null {
  const ahead = notes
    .filter((note) => note.status === "open")
    .flatMap((note) => [note.due_confidence === "none" ? null : note.due, note.snoozed_until])
    .map((iso) => (iso === null ? NaN : Date.parse(iso)))
    .filter((at) => !Number.isNaN(at) && at > now.getTime());
  return ahead.length === 0 ? null : new Date(Math.min(...ahead));
}
