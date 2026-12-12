import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import "./capture.css";

export interface CaptureWindowProps {
  /** Persists the note. Must reject if the note was not saved. */
  save: (text: string) => Promise<unknown>;
  hide: () => Promise<void> | void;
  /** Subscribes to "window was shown"; returns an unsubscribe function. */
  onShown: (callback: () => void) => () => void;
}

export function CaptureWindow({ save, hide, onShown }: CaptureWindowProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => onShown(() => input.current?.focus()), [onShown]);

  async function submit() {
    const value = text.trim();
    if (value.length === 0 || saving.current) return;
    saving.current = true;
    try {
      await save(value);
    } catch (err) {
      // Keep the text so the user can retry: a note is never silently dropped.
      setError(`Not saved: ${err instanceof Error ? err.message : String(err)}`);
      return;
    } finally {
      saving.current = false;
    }
    setText("");
    setError(null);
    await hide();
  }

  async function dismiss() {
    setText("");
    setError(null);
    await hide();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Let IME composition (e.g. Japanese, Chinese input) finish first.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      void dismiss();
    }
  }

  return (
    <div className="capture">
      <input
        ref={input}
        className="capture-input"
        aria-label="New note"
        placeholder="Capture a thought…"
        value={text}
        autoFocus
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => {
          setText(event.target.value);
          if (error) setError(null);
        }}
        onKeyDown={handleKeyDown}
      />
      {error && (
        <p className="capture-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
