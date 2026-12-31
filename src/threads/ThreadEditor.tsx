import {
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { isComposing } from "../domain/keys";
import { applyShortcut, oneLine, type Block } from "./blocks";
import { backspaceAt, indentAt, pasteAt, splitAt } from "./editing";
import { isChecked } from "./links";

export interface Focus {
  key: string;
  caret: number;
}

export interface ThreadEditorProps {
  blocks: readonly Block[];
  onChange: (blocks: Block[]) => void;
  /** Where the caret should go next (a line's key and offset); null leaves focus alone. */
  focus: Focus | null;
  onFocusChange: (focus: Focus | null) => void;
  /** A linked checkbox's reminder status, or null when it is gone. */
  statusOf: (id: string) => "open" | "done" | null;
  /** Ticks or reopens the reminder behind a linked checkbox. */
  onToggleLinked: (id: string, done: boolean) => void;
  /** The caret left a line (it may now want a reminder of its own). */
  onLeaveLine?: (key: string) => void;
  label: string;
}

/**
 * The thread page's editor: one auto-growing text field per line, with
 * markdown shortcuts ("- " bullet, "[] " checkbox, "# " heading), Enter to
 * carry the list on, Backspace at the start to undo a marker, Tab / Shift+Tab
 * to indent, ⌘Enter to tick. Arrow keys at a line's start or end move between
 * lines. Stateless: the lines and the caret target live in the parent.
 */
export function ThreadEditor({
  blocks,
  onChange,
  focus,
  onFocusChange,
  statusOf,
  onToggleLinked,
  onLeaveLine,
  label,
}: ThreadEditorProps) {
  const fields = useRef(new Map<string, HTMLTextAreaElement>());

  // Each field grows with its text.
  useLayoutEffect(() => {
    fields.current.forEach((el) => {
      el.style.height = "auto";
      if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
    });
  });

  // Put the caret where the last edit asked for it.
  useLayoutEffect(() => {
    if (!focus) return;
    const el = fields.current.get(focus.key);
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    const at = Math.min(focus.caret, el.value.length);
    el.setSelectionRange(at, at);
    onFocusChange(null);
  }, [focus, onFocusChange]);

  function apply(edit: { blocks: Block[]; focus: { index: number; caret: number } } | null) {
    if (!edit) return false;
    onChange(edit.blocks);
    const target = edit.blocks[edit.focus.index];
    if (target) onFocusChange({ key: target.key, caret: edit.focus.caret });
    return true;
  }

  function setText(index: number, raw: string, caret: number) {
    const b = blocks[index];
    if (!b) return;
    // Dictation and services can put line breaks into a field; a line stays one line.
    const text = oneLine(raw);
    const typed = { ...b, text };
    const shortcut = applyShortcut(typed);
    const next = shortcut ?? typed;
    onChange(blocks.map((x, i) => (i === index ? next : x)));
    if (shortcut) {
      onFocusChange({
        key: b.key,
        caret: Math.max(0, caret - (text.length - shortcut.text.length)),
      });
    }
  }

  function toggle(index: number) {
    const b = blocks[index];
    if (!b || b.kind !== "check") return;
    const checked = !isChecked(b, statusOf);
    onChange(blocks.map((x, i) => (i === index ? { ...x, checked } : x)));
    if (b.link) onToggleLinked(b.link, checked);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>, index: number) {
    if (isComposing(event)) return;
    const el = event.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const collapsed = start === end;
    const b = blocks[index];
    if (!b) return;
    let handled = false;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      toggle(index);
      handled = b.kind === "check";
    } else if (event.key === "Enter") {
      // Shift+Enter too: a line break inside a line couldn't be saved as one.
      handled = apply(splitAt(blocks, index, start, end));
    } else if (event.key === "Backspace" && collapsed && start === 0 && !event.metaKey) {
      handled = apply(backspaceAt(blocks, index));
    } else if (event.key === "Tab" && !event.metaKey && !event.altKey) {
      const next = indentAt(blocks, index, event.shiftKey ? -1 : 1);
      if (next) onChange(next);
      // Tab never leaves the page from a list line.
      handled = b.kind === "bullet" || b.kind === "check" || next !== null;
    } else if (event.key === "ArrowUp" && collapsed && start === 0 && index > 0) {
      const prev = blocks[index - 1];
      if (prev) onFocusChange({ key: prev.key, caret: prev.text.length });
      handled = true;
    } else if (
      event.key === "ArrowDown" &&
      collapsed &&
      start === el.value.length &&
      index < blocks.length - 1
    ) {
      const next = blocks[index + 1];
      if (next) onFocusChange({ key: next.key, caret: 0 });
      handled = true;
    }
    if (handled) event.preventDefault();
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>, index: number) {
    const el = event.currentTarget;
    const text = event.clipboardData.getData("text/plain");
    if (apply(pasteAt(blocks, index, el.selectionStart, el.selectionEnd, text))) {
      event.preventDefault();
    }
  }

  const only = blocks.length === 1;
  return (
    <div className="thread-editor" role="group" aria-label={label}>
      {blocks.map((b, index) => {
        const checked = isChecked(b, statusOf);
        const placeholder =
          only && b.kind === "text"
            ? "Write anything. - for a bullet, [] for a checkbox, # for a heading"
            : b.kind === "heading"
              ? "Heading"
              : undefined;
        return (
          <div
            key={b.key}
            className={`thread-line is-${b.kind}${checked ? " is-checked" : ""}`}
            data-indent={b.indent}
            style={{ "--indent": b.indent } as CSSProperties}
          >
            {b.kind === "bullet" && <span className="thread-bullet" aria-hidden="true" />}
            {b.kind === "check" && (
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                aria-label={checked ? `Untick ${b.text}` : `Tick ${b.text}`}
                className="thread-check"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggle(index)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M4.5 8.5 7 11l4.5-5.5" />
                </svg>
              </button>
            )}
            <textarea
              ref={(el) => {
                if (el) fields.current.set(b.key, el);
                else fields.current.delete(b.key);
              }}
              className="thread-field"
              rows={1}
              value={b.text}
              spellCheck
              aria-label={b.kind === "heading" ? "Heading" : "Line"}
              {...(placeholder ? { placeholder } : {})}
              onChange={(e) => setText(index, e.target.value, e.target.selectionStart)}
              onKeyDown={(e) => onKeyDown(e, index)}
              onPaste={(e) => onPaste(e, index)}
              onBlur={() => onLeaveLine?.(b.key)}
            />
            {b.kind === "check" && b.link && (
              <span
                className="thread-linked"
                role="img"
                aria-label="Also a reminder"
                title="Also a reminder in your list"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M8 2.5a3.5 3.5 0 0 0-3.5 3.5v2.5L3 11h10l-1.5-2.5V6A3.5 3.5 0 0 0 8 2.5ZM6.5 13a1.5 1.5 0 0 0 3 0" />
                </svg>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
