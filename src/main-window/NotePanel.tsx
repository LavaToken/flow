import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import {
  DOMAINS,
  RECURRENCE_LABELS,
  RECURRENCES,
  URGENCIES,
  URGENCY_LABELS,
  type Domain,
  type Recurrence,
  type Urgency,
} from "../domain/note";
import { isSnoozeOption, SNOOZE_OPTIONS, type SnoozeOption } from "../domain/snooze";
import { DEFAULT_TIME, type DetailsDraft } from "./details";

const DOMAIN_LABELS: Record<Domain, string> = {
  school: "School",
  career: "Career",
  personal: "Personal",
  other: "Other",
};

export interface NotePanelProps {
  noteId: string;
  draft: DetailsDraft;
  /** Today as `YYYY-MM-DD` in the user's zone: where "Add date" starts. */
  today: string;
  /** Playing the closing animation: controls are inert. */
  leaving: boolean;
  onChange: (draft: DetailsDraft) => void;
  /** Writes the current draft. */
  onSave: () => void;
  onRevert: () => void;
  /** "3:40 PM" while the note is snoozed, else null. */
  snoozedLabel?: string | null;
  /** Snoozes the note, or wakes it (null). Without it there is no snooze control. */
  onSnooze?: (option: SnoozeOption | null) => void;
}

/**
 * The details that open under the selected note: due date, time, domain,
 * urgency, repeat and snooze, as quiet inline controls. A pick from a menu or
 * clearing the date or time saves at once; a date or time saves when its field loses
 * focus or on Enter. A time picked without a date gets the next day it comes
 * round. Escape reverts. The title is edited on the row itself.
 */
export function NotePanel({
  noteId,
  draft,
  today,
  leaving,
  onChange,
  onSave,
  onRevert,
  snoozedLabel = null,
  onSnooze,
}: NotePanelProps) {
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
        <DueChip
          id={id("date")}
          type="date"
          value={draft.date}
          start={today}
          icon={
            <>
              <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
              <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
            </>
          }
          onChange={(date) => onChange({ ...draft, date, time: date ? draft.time : "" })}
          onSave={onSave}
        />
        <DueChip
          id={id("time")}
          type="time"
          value={draft.time}
          start={DEFAULT_TIME}
          icon={
            <>
              <circle cx="8" cy="8" r="5.5" />
              <path d="M8 5v3.2l2 1.3" />
            </>
          }
          onChange={(time) => onChange({ ...draft, time })}
          onSave={onSave}
        />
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
        <span className="note-chip">
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M3 7.5a5 5 0 0 1 8.6-3.4L13 5.5M13 2.5v3h-3M13 8.5a5 5 0 0 1-8.6 3.4L3 10.5M3 13.5v-3h3" />
          </svg>
          <select
            id={id("repeat")}
            aria-label="Repeat"
            value={draft.recurrence}
            onChange={(e) => {
              const value = e.target.value;
              const recurrence = RECURRENCES.find((r) => r === value) ?? "";
              onChange({ ...draft, recurrence });
              onSave();
            }}
          >
            <option value="">Doesn&apos;t repeat</option>
            {RECURRENCES.map((r: Recurrence) => (
              <option key={r} value={r}>
                {RECURRENCE_LABELS[r]}
              </option>
            ))}
          </select>
        </span>
        {onSnooze && (
          <span className={`note-chip${snoozedLabel ? " is-active" : ""}`}>
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M8 3.5a4.5 4.5 0 1 0 4.5 4.5M9.5 2.5h3l-3 3.5h3" />
            </svg>
            <select
              id={id("snooze")}
              aria-label="Snooze"
              value=""
              onChange={(e) => {
                const value = e.target.value;
                if (value === "wake") onSnooze(null);
                else if (isSnoozeOption(value)) onSnooze(value);
              }}
            >
              <option value="" disabled>
                {snoozedLabel ? `Snoozed until ${snoozedLabel}` : "Snooze"}
              </option>
              {SNOOZE_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
              {snoozedLabel && <option value="wake">Wake now</option>}
            </select>
          </span>
        )}
      </div>
    </div>
  );
}

interface DueChipProps {
  id: string;
  type: "date" | "time";
  /** "" when unset. */
  value: string;
  /** The value "Add date" / "Add time" fills in, ready to change. */
  start: string;
  icon: ReactNode;
  onChange: (value: string) => void;
  onSave: () => void;
}

/**
 * The due date or time. Unset, it is an "Add …" button rather than an empty
 * field: WebKit fills an empty date or time field with the current one, which
 * looks like a value the note doesn't have.
 */
function DueChip({ id, type, value, start, icon, onChange, onSave }: DueChipProps) {
  // Keeps the field up while it is being retyped and is empty for a moment.
  const [editing, setEditing] = useState(false);
  return (
    <span className="note-chip">
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        {icon}
      </svg>
      {value === "" && !editing ? (
        <button
          type="button"
          className="note-chip-add"
          onClick={() => {
            setEditing(true);
            onChange(start);
          }}
        >
          Add {type}
        </button>
      ) : (
        <input
          id={id}
          type={type}
          aria-label={type === "date" ? "Date" : "Time"}
          value={value}
          autoFocus={editing}
          onFocus={() => setEditing(true)}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            setEditing(false);
            onSave();
          }}
        />
      )}
      {value !== "" && (
        <button
          type="button"
          className="note-chip-clear"
          aria-label={`Clear ${type}`}
          onClick={() => {
            onChange("");
            onSave();
          }}
        >
          ×
        </button>
      )}
    </span>
  );
}

function blurActive() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}
