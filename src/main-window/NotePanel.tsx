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
import { isComposing } from "../domain/keys";
import { describeRemindBefore, REMIND_OPTIONS } from "../domain/reminder";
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
  /** What the user typed, when the row shows something else. */
  typed?: string | null;
  /** Why the note couldn't be sorted, with a way to try again. */
  failure?: { reason: string; retrying: boolean; onRetry: () => void } | null;
}

/**
 * The details that open under the selected note: due date, time, domain,
 * reminder, urgency, repeat and snooze, as quiet inline controls. A pick from a menu or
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
  typed = null,
  failure = null,
}: NotePanelProps) {
  const early = draft.remind_before;
  const remindOptions: number[] = [...REMIND_OPTIONS];
  // One from the note's own words ("remind me at 7am") may not be on the list.
  if (early && !remindOptions.includes(early)) remindOptions.push(early);
  remindOptions.sort((a, b) => a - b);
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (isComposing(event)) return;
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
          onChange={(date) =>
            onChange({
              ...draft,
              date,
              time: date ? draft.time : "",
              remind_before: date ? draft.remind_before : null,
            })
          }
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
        {draft.date !== "" && (
          <span className={`note-chip${early ? " is-active" : ""}`}>
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M8 2.5a3.5 3.5 0 0 0-3.5 3.5v2.5L3 11h10l-1.5-2.5V6A3.5 3.5 0 0 0 8 2.5ZM6.5 13a1.5 1.5 0 0 0 3 0" />
            </svg>
            <select
              id={id("remind")}
              aria-label="Reminder"
              value={early ?? 0}
              onChange={(e) => {
                const minutes = Number(e.target.value);
                onChange({ ...draft, remind_before: minutes === 0 ? null : minutes });
                onSave();
              }}
            >
              <option value={0}>
                {draft.time ? "Remind at due time" : "Remind at 9:00 that day"}
              </option>
              {remindOptions.map((m) => (
                <option key={m} value={m}>
                  Remind {describeRemindBefore(m)}
                </option>
              ))}
            </select>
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
        {failure && (
          <p className="note-panel-line">
            {failure.reason}{" "}
            <button
              type="button"
              className="notes-link"
              disabled={failure.retrying}
              onClick={failure.onRetry}
            >
              {failure.retrying ? "Trying…" : "Try again"}
            </button>
          </p>
        )}
        {typed && <p className="note-panel-line note-typed">You typed: {typed}</p>}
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
