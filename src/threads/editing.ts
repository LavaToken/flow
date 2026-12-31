import { block, continuedKind, MAX_INDENT, parseBody, type Block } from "./blocks";

/**
 * The thread editor's key behaviour as pure functions over the lines, so it
 * can be tested without a DOM. Each returns the new lines and where the caret
 * goes (`index` of the line, `caret` offset in its text).
 */

export interface Edit {
  blocks: Block[];
  focus: { index: number; caret: number };
}

function replaceAt(blocks: readonly Block[], index: number, ...items: Block[]): Block[] {
  return [...blocks.slice(0, index), ...items, ...blocks.slice(index + 1)];
}

/**
 * Enter at `caret` in line `index`. An empty bullet or checkbox ends the list:
 * an indented one moves out a level, else it becomes plain text. Otherwise the
 * line splits and the new line carries on the same kind (a heading is
 * followed by text). A ticked checkbox's new line starts unticked. Selected text
 * (`caret` to `end`) is replaced.
 */
export function splitAt(
  blocks: readonly Block[],
  index: number,
  caret: number,
  end = caret,
): Edit | null {
  const line = blocks[index];
  if (!line) return null;
  const b =
    end > caret ? { ...line, text: line.text.slice(0, caret) + line.text.slice(end) } : line;
  if (end === caret && (b.kind === "bullet" || b.kind === "check") && b.text.trim() === "") {
    const next: Block =
      b.indent > 0 ? { ...b, indent: b.indent - 1 } : { ...b, kind: "text", link: null };
    return { blocks: replaceAt(blocks, index, next), focus: { index, caret: 0 } };
  }
  // Enter at the very start of a line with text pushes the whole line down.
  if (caret === 0 && b.text !== "") {
    const empty = block(b.kind === "heading" ? "text" : b.kind, "", { indent: b.indent });
    return {
      blocks: replaceAt(blocks, index, empty, b),
      focus: { index: index + 1, caret: 0 },
    };
  }
  const kind = continuedKind(b.kind);
  const fresh = block(kind, b.text.slice(caret), { indent: kind === "text" ? 0 : b.indent });
  return {
    blocks: replaceAt(blocks, index, { ...b, text: b.text.slice(0, caret) }, fresh),
    focus: { index: index + 1, caret: 0 },
  };
}

/**
 * Backspace with the caret at the start of line `index` (nothing selected).
 * A bullet, checkbox or heading turns back into plain text first; plain text
 * joins the line above. Null when there is nothing to do (the first line).
 */
export function backspaceAt(blocks: readonly Block[], index: number): Edit | null {
  const b = blocks[index];
  if (!b) return null;
  if (b.kind !== "text") {
    const next: Block = { ...b, kind: "text", indent: 0, link: null, checked: false };
    return { blocks: replaceAt(blocks, index, next), focus: { index, caret: 0 } };
  }
  const prev = blocks[index - 1];
  if (!prev) return null;
  const joined: Block = { ...prev, text: prev.text + b.text };
  return {
    blocks: [...blocks.slice(0, index - 1), joined, ...blocks.slice(index + 1)],
    focus: { index: index - 1, caret: prev.text.length },
  };
}

/** Tab (+1) or Shift+Tab (-1) on a bullet or checkbox. Null for other lines or at the limit. */
export function indentAt(blocks: readonly Block[], index: number, delta: 1 | -1): Block[] | null {
  const b = blocks[index];
  if (!b || (b.kind !== "bullet" && b.kind !== "check")) return null;
  const indent = Math.max(0, Math.min(MAX_INDENT, b.indent + delta));
  if (indent === b.indent) return null;
  return replaceAt(blocks, index, { ...b, indent });
}

/**
 * Pasting text with line breaks into line `index` over [start, end): each
 * pasted line becomes a line of its own, markdown markers understood. The
 * first joins the text before the caret, the last the text after it. Null for
 * a single line (the browser pastes it as usual).
 */
export function pasteAt(
  blocks: readonly Block[],
  index: number,
  start: number,
  end: number,
  pasted: string,
): Edit | null {
  const b = blocks[index];
  if (!b || !/[\r\n]/.test(pasted)) return null;
  const lines = parseBody(pasted);
  const before = b.text.slice(0, start);
  const after = b.text.slice(end);
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (!first || !last) return null;
  const head: Block =
    before === "" && b.kind === "text" ? { ...first } : { ...b, text: before + first.text };
  const middle = lines.slice(1);
  const out = [head, ...middle];
  const tail = out[out.length - 1];
  if (!tail) return null;
  const caret = tail.text.length;
  out[out.length - 1] = { ...tail, text: tail.text + after };
  return {
    blocks: [...blocks.slice(0, index), ...out, ...blocks.slice(index + 1)],
    focus: { index: index + out.length - 1, caret },
  };
}

/**
 * Where to type after the "Notes" heading, for the "Add notes?" prompt: the
 * first empty line in that section, else a new bullet at its end. When there
 * is no such heading, one is added at the end.
 */
export function notesSpot(blocks: readonly Block[], heading: string): Edit {
  let at = blocks.findIndex(
    (b) => b.kind === "heading" && b.text.trim().toLowerCase() === heading.toLowerCase(),
  );
  let out = [...blocks];
  if (at < 0) {
    // Drop a lone blank line rather than keep it above the new heading.
    if (out.length === 1 && out[0]?.text === "") out = [];
    out.push(block("heading", heading));
    at = out.length - 1;
  }
  let end = at + 1;
  while (end < out.length && out[end]?.kind !== "heading") {
    const b = out[end];
    if (b && b.kind !== "heading" && b.text.trim() === "") {
      return { blocks: out, focus: { index: end, caret: 0 } };
    }
    end += 1;
  }
  out.splice(end, 0, block("bullet"));
  return { blocks: out, focus: { index: end, caret: 0 } };
}
