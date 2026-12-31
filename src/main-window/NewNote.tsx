import { forwardRef, useRef, useState, type KeyboardEvent } from "react";
import { isComposing } from "../domain/keys";
import type { When } from "../domain/parser";
import { useWhenPreview } from "../notes/useWhenPreview";
import { prefersReducedMotion } from "./motion";

export interface NewNoteProps {
  /** Saves the raw text, exactly like the capture bar. */
  save: (text: string) => Promise<unknown>;
  /** Reads the date in the text, shown before it is saved. */
  readWhen?: (text: string) => Promise<When>;
}

const SENT_MS = 260;

/**
 * A quiet field at the bottom of the list for adding a note without the
 * capture bar. Enter saves (raw text first; enrichment sorts it later) and
 * clears; Escape clears and leaves the field. Text is kept if saving fails.
 */
export const NewNote = forwardRef<HTMLInputElement, NewNoteProps>(function NewNote(
  { save, readWhen },
  ref,
) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const saving = useRef(false);
  const when = useWhenPreview(text, readWhen);

  async function submit() {
    const value = text.trim();
    const submitted = text;
    if (value.length === 0 || saving.current) return;
    saving.current = true;
    try {
      await save(value);
    } catch (err) {
      setError(`Not saved: ${err instanceof Error ? err.message : String(err)}`);
      saving.current = false;
      return;
    }
    setError(null);
    // Anything typed while it was saving is the next note.
    setText((now) => (now.startsWith(submitted) ? now.slice(submitted.length).trimStart() : now));
    setSent(true);
    setTimeout(() => setSent(false), prefersReducedMotion() ? 0 : SENT_MS);
    saving.current = false;
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (isComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setText("");
      setError(null);
      event.currentTarget.blur();
    }
  }

  return (
    <div className={`new-note${sent ? " is-sent" : ""}${error ? " is-error" : ""}`}>
      <svg className="new-note-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M8 3.5v9M3.5 8h9" />
      </svg>
      <input
        ref={ref}
        className="new-note-input"
        aria-label="New note"
        placeholder="New note"
        value={text}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={onKeyDown}
      />
      {when ? (
        <span className="new-note-when" role="status">
          {when}
        </span>
      ) : (
        text.trim() !== "" && <span className="new-note-hint">return</span>
      )}
      {error && (
        <p className="new-note-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
});
