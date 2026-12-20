import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { prefersReducedMotion } from "../main-window/motion";
import "./capture.css";

export interface CaptureWindowProps {
  /** Persists the note. Must reject if the note was not saved. */
  save: (text: string) => Promise<unknown>;
  hide: () => Promise<void> | void;
  /** Subscribes to "window was shown"; returns an unsubscribe function. */
  onShown: (callback: () => void) => () => void;
  /**
   * The reminder whose thread this text would be added to ("for Sam meeting: …"),
   * shown in the bar before Enter; null when it would be saved as a note.
   */
  threadTarget?: (text: string) => Promise<string | null>;
}

/** How long the "sent" animation plays after a note is saved, before the bar hides (ms). */
export const SENT_MS = 260;

/** Restarts a CSS animation class on `el` (removing and re-adding it). */
function replay(el: HTMLElement | null, className: string) {
  if (!el) return;
  el.classList.remove(className);
  el.getBoundingClientRect(); // Reflow, so the animation starts over.
  el.classList.add(className);
}

/**
 * The quick-capture bar, styled like a system search field. Enter saves (the
 * text lifts away and a tick draws in), Escape discards. Clicking outside hides
 * the window too (see capture.rs) and keeps the draft for next time.
 */
export function CaptureWindow({ save, hide, onShown, threadTarget }: CaptureWindowProps) {
  const [text, setText] = useState("");
  const [target, setTarget] = useState<{ text: string; label: string } | null>(null);
  useEffect(() => {
    if (!threadTarget || !text.includes(":")) return;
    let current = true;
    threadTarget(text).then(
      (label) => {
        if (current) setTarget(label === null ? null : { text, label });
      },
      () => {
        if (current) setTarget(null);
      },
    );
    return () => {
      current = false;
    };
  }, [text, threadTarget]);
  // Only for the text it was worked out for, so it never lingers after edits.
  const targetLabel = target?.text === text ? target.label : null;
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      onShown(() => {
        input.current?.focus();
        replay(bar.current, "is-entering");
      }),
    [onShown],
  );

  useEffect(() => {
    if (error) replay(bar.current, "is-error");
  }, [error]);

  async function submit() {
    const value = text.trim();
    if (value.length === 0 || saving.current) return;
    saving.current = true;
    try {
      // Saved before any animation: the note is never waiting on the UI.
      await save(value);
    } catch (err) {
      // Keep the text so the user can retry: a note is never silently dropped.
      setError(`Not saved: ${err instanceof Error ? err.message : String(err)}`);
      saving.current = false;
      return;
    }
    setError(null);
    setSent(true);
    const delay = prefersReducedMotion() ? 0 : SENT_MS;
    await new Promise((resolve) => setTimeout(resolve, delay));
    setText("");
    setSent(false);
    saving.current = false;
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

  const hasText = text.trim() !== "";
  return (
    <div
      ref={bar}
      className={`capture is-entering${hasText ? " has-text" : ""}${sent ? " is-sent" : ""}`}
    >
      <span className="capture-icon" aria-hidden="true">
        <svg className="capture-pencil" viewBox="0 0 24 24">
          <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
          <path d="m13.5 6.5 4 4" />
        </svg>
        <svg className="capture-tick" viewBox="0 0 24 24">
          <path d="M5 12.5 10 17l9-10" />
        </svg>
      </span>
      <input
        ref={input}
        className="capture-input"
        aria-label="New note"
        placeholder="Capture a thought…"
        value={text}
        autoFocus
        spellCheck={false}
        autoComplete="off"
        readOnly={sent}
        onChange={(event) => {
          setText(event.target.value);
          if (error) setError(null);
        }}
        onKeyDown={handleKeyDown}
      />
      {error ? (
        <p className="capture-error" role="alert">
          {error}
        </p>
      ) : targetLabel ? (
        <span className="capture-thread" title={`Adds a line to the thread of ${targetLabel}`}>
          ↳ {targetLabel}
        </span>
      ) : (
        <kbd className="capture-hint" aria-hidden="true">
          return
        </kbd>
      )}
    </div>
  );
}
