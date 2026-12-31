import { useEffect, useMemo, useRef, useState } from "react";
import { parseBody, serializeBlocks } from "./blocks";
import { isChecked } from "./links";

export interface ThreadReaderProps {
  body: string;
  /** A linked checkbox's reminder status, or null when it is gone. */
  statusOf: (id: string) => "open" | "done" | null;
  /** Saves the body after a checkbox was ticked here; `base` is the body it was ticked in. */
  save: (body: string, base: string) => void;
  /** Ticks or reopens the reminder behind a linked checkbox. */
  onToggleLinked: (id: string, done: boolean) => void;
  /** Escape, ← or Backspace. */
  onBack: () => void;
}

/**
 * A thread to read through, for the crop-out window: headings, bullets and
 * checkboxes, one line highlighted. ↑/↓ (or j/k) step through the lines, Space
 * ticks a checkbox, Escape goes back. Text isn't edited here.
 */
export function ThreadReader({ body, statusOf, save, onToggleLinked, onBack }: ThreadReaderProps) {
  const blocks = useMemo(() => parseBody(body), [body]);
  /** Lines worth stepping through: anything with text that isn't a heading. */
  const steps = useMemo(
    () => blocks.flatMap((b, i) => (b.kind !== "heading" && b.text.trim() !== "" ? [i] : [])),
    [blocks],
  );
  const [current, setCurrent] = useState(0);
  const at = steps[Math.min(current, steps.length - 1)] ?? -1;
  const items = useRef(new Map<number, HTMLLIElement>());

  useEffect(() => {
    items.current.get(at)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const latest = useRef({ body, blocks, steps, at, statusOf, save, onToggleLinked, onBack });
  useEffect(() => {
    latest.current = { body, blocks, steps, at, statusOf, save, onToggleLinked, onBack };
  });

  function toggle(index: number) {
    const {
      body: base,
      blocks: all,
      statusOf: status,
      save: write,
      onToggleLinked: link,
    } = latest.current;
    const b = all[index];
    if (!b || b.kind !== "check") return;
    const checked = !isChecked(b, status);
    write(serializeBlocks(all.map((x, i) => (i === index ? { ...x, checked } : x))), base);
    if (b.link) link(b.link, checked);
  }
  const toggleRef = useRef(toggle);
  useEffect(() => {
    toggleRef.current = toggle;
  });

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const { steps: list, at: index, onBack: back } = latest.current;
      switch (event.key) {
        case "ArrowDown":
        case "j":
          setCurrent((c) => Math.min(list.length - 1, Math.min(c, list.length - 1) + 1));
          break;
        case "ArrowUp":
        case "k":
          setCurrent((c) => Math.max(0, Math.min(c, list.length - 1) - 1));
          break;
        case " ":
        case "x":
          toggleRef.current(index);
          break;
        case "Escape":
        case "ArrowLeft":
        case "Backspace":
          back();
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (steps.length === 0) return <p className="mini-empty">Nothing in this thread yet.</p>;
  return (
    <ul className="mini-thread" aria-label="Thread">
      {blocks.map((b, i) => {
        if (b.text.trim() === "") return null;
        if (b.kind === "heading") {
          return (
            <li key={b.key} className="mini-thread-heading" role="presentation">
              {b.text}
            </li>
          );
        }
        const checked = isChecked(b, statusOf);
        const step = steps.indexOf(i);
        return (
          <li
            key={b.key}
            id={`thread-line-${i}`}
            ref={(el) => {
              if (el) items.current.set(i, el);
              else items.current.delete(i);
            }}
            className={`mini-thread-line is-${b.kind}${i === at ? " is-current" : ""}${checked ? " is-checked" : ""}`}
            style={{ paddingLeft: `${8 + b.indent * 14}px` }}
            aria-current={i === at ? "true" : undefined}
            onClick={() => setCurrent(step)}
          >
            {b.kind === "check" ? (
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                aria-label={checked ? `Untick ${b.text}` : `Tick ${b.text}`}
                className="thread-check"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setCurrent(step);
                  toggle(i);
                }}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M4.5 8.5 7 11l4.5-5.5" />
                </svg>
              </button>
            ) : (
              b.kind === "bullet" && <span className="thread-bullet" aria-hidden="true" />
            )}
            <span className="mini-thread-text">{b.text}</span>
          </li>
        );
      })}
    </ul>
  );
}
