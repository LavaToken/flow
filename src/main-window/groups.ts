import { dueState, type DueState } from "../domain/due";
import { DOMAINS, type Domain, type Note } from "../domain/note";

export type GroupKey = "unsorted" | Domain;

export interface NoteGroup {
  key: GroupKey;
  label: string;
  notes: Note[];
}

const LABELS: Record<GroupKey, string> = {
  unsorted: "Unsorted",
  school: "School",
  career: "Career",
  personal: "Personal",
  other: "Other",
};

/**
 * No domain yet: not enriched (pending or failed) and not sorted by the user.
 * Shown in "Unsorted". A domain the user picks moves the note out at once.
 */
export function isUnsorted(note: Note): boolean {
  return note.domain === null;
}

/** Open notes first (soonest due, then newest); done notes last (newest first). */
function compare(a: Note, b: Note): number {
  if (a.status !== b.status) return a.status === "open" ? -1 : 1;
  if (a.status === "open" && a.due !== b.due) {
    if (a.due === null) return 1;
    if (b.due === null) return -1;
    return a.due < b.due ? -1 : 1;
  }
  return b.created_at.localeCompare(a.created_at);
}

/** "Unsorted" first, then each domain in DOMAINS order. Empty groups are left out. */
export function groupNotes(notes: Note[]): NoteGroup[] {
  const keys: GroupKey[] = ["unsorted", ...DOMAINS];
  return keys
    .map((key) => ({
      key,
      label: LABELS[key],
      notes: notes
        .filter((n) => (key === "unsorted" ? isUnsorted(n) : !isUnsorted(n) && n.domain === key))
        .sort(compare),
    }))
    .filter((g) => g.notes.length > 0);
}

/** The text a note is listed under: its title (from enrichment or the user), else what was typed. */
export function noteLabel(note: Note): string {
  return note.title ?? note.raw_text;
}

/**
 * Short due label in `tz`: "Fri, Dec 18" for a day (fuzzy), plus the time
 * when the note named one (exact). Null when there is no due date.
 */
export function formatDue(note: Note, tz: string, locale?: string): string | null {
  if (note.due === null || note.due_confidence === "none") return null;
  const options: Intl.DateTimeFormatOptions = {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(note.due_confidence === "exact" ? { hour: "numeric", minute: "2-digit" } : {}),
  };
  return new Intl.DateTimeFormat(locale, options).format(new Date(note.due));
}

/**
 * The due label with where it stands at `now`: "Overdue · Tue, Dec 15",
 * "Today · 3:30 PM", "Today" (a day without a time), or the plain date.
 * Null when there is no due date.
 */
export function dueLabel(
  note: Note,
  now: Date,
  tz: string,
  locale?: string,
): { text: string; state: DueState } | null {
  const date = formatDue(note, tz, locale);
  if (date === null || note.due === null) return null;
  const state = dueState(note, now, tz);
  if (state === "overdue") return { text: `Overdue · ${date}`, state };
  if (state === "today") {
    if (note.due_confidence !== "exact") return { text: "Today", state };
    const time = new Intl.DateTimeFormat(locale, {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(note.due));
    return { text: `Today · ${time}`, state };
  }
  return { text: date, state };
}
