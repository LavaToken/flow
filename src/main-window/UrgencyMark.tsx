import { URGENCY_LABELS, type Urgency } from "../domain/note";

/** A small flag in the urgency's colour, shown on a note's row. Nothing for no urgency. */
export function UrgencyMark({ urgency }: { urgency: Urgency | null }) {
  if (urgency === null) return null;
  const label = `${URGENCY_LABELS[urgency]} urgency`;
  return (
    <svg
      className={`urgency-mark note-urgency-${urgency}`}
      viewBox="0 0 16 16"
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <path d="M4 14V2.5M4 3h7.5l-1.6 2.75L11.5 8.5H4" />
    </svg>
  );
}
