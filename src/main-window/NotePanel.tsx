import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { DOMAINS, URGENCIES, URGENCY_LABELS, type Domain, type Urgency } from "../domain/note";
import type { DetailsDraft } from "./details";

const DOMAIN_LABELS: Record<Domain, string> = {
  school: "School",
  career: "Career",
  personal: "Personal",
  other: "Other",
};

export interface NotePanelProps {
  noteId: string;
  draft: DetailsDraft;
  /** Playing the closing animation: controls are inert. */
  leaving: boolean;
  onChange: (draft: DetailsDraft) => void;
  /** Writes the current draft. */
  onSave: () => void;
  onRevert: () => void;
}

/**
 * The details that open under the selected note: due date, time, domain and
 * urgency, as quiet inline controls. A domain or urgency pick or clearing the date saves at once; a
 * date or time saves when its field loses focus or on Enter. Escape reverts.
 * The title is edited on the row itself.
 */
export function NotePanel({ noteId, draft, leaving, onChange, onSave, onRevert }: NotePanelProps) {
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      onSave();
      blurActive();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onRevert();
      blurActive();
    }
  }

  const id = (field: string) => `note-${noteId}-${field}`;
  return (
    <div className={`note-panel${leaving ? " is-leaving" : ""}`} inert={leaving}>
      <div
        className="note-panel-inner"
        role="group"
        aria-label="Note details"
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="note-chip">
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
            <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
          </svg>
          <input
            id={id("date")}
            type="date"
            aria-label="Date"
            value={draft.date}
            onChange={(e) =>
              onChange({ ...draft, date: e.target.value, time: e.target.value ? draft.time : "" })
            }
            onBlur={onSave}
          />
          {draft.date !== "" && (
            <button
              type="button"
              className="note-chip-clear"
              aria-label="Clear date"
              onClick={() => {
                onChange({ ...draft, date: "", time: "" });
                onSave();
              }}
            >
              ×
            </button>
          )}
        </span>
        {draft.date !== "" && (
          <span className="note-chip">
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <circle cx="8" cy="8" r="5.5" />
              <path d="M8 5v3.2l2 1.3" />
            </svg>
            <input
              id={id("time")}
              type="time"
              aria-label="Time"
              value={draft.time}
              onChange={(e) => onChange({ ...draft, time: e.target.value })}
              onBlur={onSave}
            />
          </span>
        )}
        <span className="note-chip">
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M2.5 4.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2z" />
            <path d="M5.5 6.5h5M5.5 9.5h3" />
          </svg>
          <select
            id={id("domain")}
            aria-label="Domain"
            value={draft.domain}
            onChange={(e) => {
              onChange({ ...draft, domain: e.target.value as Domain | "" });
              onSave();
            }}
          >
            <option value="">Unsorted</option>
            {DOMAINS.map((d) => (
              <option key={d} value={d}>
                {DOMAIN_LABELS[d]}
              </option>
            ))}
          </select>
        </span>
        <span
          className={`note-chip${draft.urgency === null ? "" : ` note-urgency-${draft.urgency}`}`}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M4 14V2.5M4 3h7.5l-1.6 2.75L11.5 8.5H4" />
          </svg>
          <select
            id={id("urgency")}
            aria-label="Urgency"
            value={draft.urgency ?? ""}
            onChange={(e) => {
              const value = Number(e.target.value);
              const urgency = URGENCIES.find((u) => u === value) ?? null;
              onChange({ ...draft, urgency });
              onSave();
            }}
          >
            <option value="">No urgency</option>
            {URGENCIES.map((u: Urgency) => (
              <option key={u} value={u}>
                {URGENCY_LABELS[u]}
              </option>
            ))}
          </select>
        </span>
      </div>
    </div>
  );
}

function blurActive() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}
