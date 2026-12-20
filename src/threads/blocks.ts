/**
 * A thread's body as lines ("blocks") and back. The stored form is plain
 * markdown, kept to what a thread needs: `# heading`, `- bullet`,
 * `- [ ] checkbox` / `- [x] done`, plain text, and two spaces of indent per
 * level. A checkbox that became its own reminder carries the note's id in a
 * trailing `<!-- flow:id -->` comment, which other markdown tools hide. Pure.
 */

export type BlockKind = "text" | "heading" | "bullet" | "check";

export interface Block {
  /** Stable React key for this editing session; not stored. */
  key: string;
  kind: BlockKind;
  text: string;
  /** Checkboxes only. */
  checked: boolean;
  /** Bullets and checkboxes: 0 to MAX_INDENT. */
  indent: number;
  /** Checkboxes: the id of the reminder made from this line, if any. */
  link: string | null;
}

export const MAX_INDENT = 3;

let counter = 0;
/** A fresh key for a block made in the editor. */
export function blockKey(): string {
  counter += 1;
  return `b${counter}`;
}

export function block(kind: BlockKind, text = "", rest: Partial<Omit<Block, "key">> = {}): Block {
  return {
    key: blockKey(),
    kind,
    text,
    checked: false,
    indent: 0,
    link: null,
    ...rest,
  };
}

const LINK = /\s*<!--\s*flow:([\w-]+)\s*-->\s*$/;
const CHECK = /^[-*] \[([ xX])\] ?(.*)$/;
const BULLET = /^[-*] (.*)$/;
const HEADING = /^#{1,6} (.*)$/;

function parseLine(line: string): Block {
  const spaces = /^ */.exec(line)?.[0].length ?? 0;
  const indent = Math.min(MAX_INDENT, Math.floor(spaces / 2));
  let rest = line.slice(spaces);
  const check = CHECK.exec(rest);
  if (check) {
    let text = check[2] ?? "";
    const link = LINK.exec(text);
    if (link) text = text.slice(0, link.index);
    return block("check", text, {
      checked: check[1] !== " ",
      indent,
      link: link?.[1] ?? null,
    });
  }
  const bullet = BULLET.exec(rest);
  if (bullet) return block("bullet", bullet[1] ?? "", { indent });
  const heading = HEADING.exec(rest);
  if (heading) return block("heading", heading[1] ?? "");
  // A line that was a bare "-" (an empty bullet) stays a bullet.
  if (rest === "-" || rest === "*") return block("bullet", "", { indent });
  rest = line.trimStart();
  return block("text", rest);
}

/** The blocks in `body`. An empty body is one empty text line, ready to type into. */
export function parseBody(body: string): Block[] {
  const lines = body.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines.length === 1 && lines[0] === "") return [block("text")];
  return lines.map(parseLine);
}

function serializeBlock(b: Block): string {
  const pad = "  ".repeat(b.indent);
  switch (b.kind) {
    case "heading":
      return `# ${b.text}`;
    case "bullet":
      return b.text === "" ? `${pad}-` : `${pad}- ${b.text}`;
    case "check": {
      const link = b.link ? ` <!-- flow:${b.link} -->` : "";
      return `${pad}- [${b.checked ? "x" : " "}] ${b.text}${link}`;
    }
    default:
      return b.text;
  }
}

/** Markdown for `blocks`, trailing blank lines dropped. */
export function serializeBlocks(blocks: readonly Block[]): string {
  const out = blocks.map(serializeBlock).join("\n");
  return out.replace(/\s+$/, "");
}

/**
 * A markdown shortcut typed at the start of a plain line: "- " or "* " makes a
 * bullet, "[] " / "[ ] " / "- [ ] " a checkbox, "# " a heading. Returns the
 * block it turns into (the prefix removed), or null when there is none. A
 * bullet that gets "[] " typed at its start becomes a checkbox.
 */
export function applyShortcut(b: Block): Block | null {
  if (b.kind === "text") {
    const check = /^(?:[-*] )?\[[ xX]?\] (.*)$/s.exec(b.text);
    if (check) return { ...b, kind: "check", text: check[1] ?? "", checked: false };
    const bullet = /^[-*] (.*)$/s.exec(b.text);
    if (bullet) return { ...b, kind: "bullet", text: bullet[1] ?? "" };
    const heading = /^#{1,6} (.*)$/s.exec(b.text);
    if (heading) return { ...b, kind: "heading", text: heading[1] ?? "", indent: 0 };
    return null;
  }
  if (b.kind === "bullet") {
    const check = /^\[[ xX]?\] (.*)$/s.exec(b.text);
    if (check) return { ...b, kind: "check", text: check[1] ?? "", checked: false };
  }
  return null;
}

/** The kind a new line gets after Enter on a line of `kind`. */
export function continuedKind(kind: BlockKind): BlockKind {
  return kind === "heading" ? "text" : kind;
}

/** Whether a body holds anything the user wrote: a line that isn't blank or a heading. */
export function hasContent(body: string | null | undefined): boolean {
  if (!body) return false;
  return parseBody(body).some((b) => b.kind !== "heading" && b.text.trim() !== "");
}

/** The thread's words for search: every line's text, markers and links left out. */
export function plainText(body: string): string {
  return parseBody(body)
    .map((b) => b.text)
    .filter((t) => t.trim() !== "")
    .join("\n");
}

/** The ids of reminders made from this thread's checkboxes. */
export function linkedIds(body: string): string[] {
  return parseBody(body).flatMap((b) => (b.kind === "check" && b.link ? [b.link] : []));
}
