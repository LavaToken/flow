import { describe, expect, it } from "vitest";
import { block, serializeBlocks, type Block } from "./blocks";
import { backspaceAt, indentAt, notesSpot, pasteAt, splitAt } from "./editing";

const md = (blocks: Block[] | null | undefined) => (blocks ? serializeBlocks(blocks) : null);

describe("splitAt (Enter)", () => {
  it("carries a bullet on, splitting the text at the caret", () => {
    const edit = splitAt([block("bullet", "budget items")], 0, 6);
    expect(md(edit?.blocks)).toBe("- budget\n-  items");
    expect(edit?.focus).toEqual({ index: 1, caret: 0 });
  });

  it("starts the next checkbox unticked and keeps the indent", () => {
    const edit = splitAt([block("check", "a", { checked: true, indent: 1 })], 0, 1);
    expect(md(edit?.blocks)).toBe("  - [x] a\n  - [ ]");
  });

  it("follows a heading with plain text", () => {
    const edit = splitAt([block("heading", "Notes")], 0, 5);
    expect(edit?.blocks[1]?.kind).toBe("text");
  });

  it("ends the list on an empty bullet, stepping out of an indent first", () => {
    const nested = splitAt([block("bullet", "", { indent: 1 })], 0, 0);
    expect(nested?.blocks[0]).toMatchObject({ kind: "bullet", indent: 0 });
    const top = splitAt([block("bullet", "")], 0, 0);
    expect(top?.blocks[0]?.kind).toBe("text");
    expect(top?.blocks).toHaveLength(1);
  });

  it("pushes a line down when Enter is pressed at its start", () => {
    const edit = splitAt([block("bullet", "x")], 0, 0);
    expect(md(edit?.blocks)).toBe("-\n- x");
    expect(edit?.focus).toEqual({ index: 1, caret: 0 });
  });
});

describe("backspaceAt (at a line's start)", () => {
  it("turns a marker back into text first", () => {
    const edit = backspaceAt([block("check", "deck", { link: "n1" })], 0);
    expect(edit?.blocks[0]).toMatchObject({ kind: "text", text: "deck", link: null });
  });

  it("joins plain text onto the line above", () => {
    const edit = backspaceAt([block("bullet", "ask "), block("text", "Sam")], 1);
    expect(md(edit?.blocks)).toBe("- ask Sam");
    expect(edit?.focus).toEqual({ index: 0, caret: 4 });
  });

  it("does nothing on the first plain line", () => {
    expect(backspaceAt([block("text", "x")], 0)).toBeNull();
  });
});

describe("indentAt (Tab)", () => {
  it("indents list lines up to the limit", () => {
    expect(indentAt([block("bullet", "a")], 0, 1)?.[0]?.indent).toBe(1);
    expect(indentAt([block("bullet", "a", { indent: 3 })], 0, 1)).toBeNull();
    expect(indentAt([block("bullet", "a")], 0, -1)).toBeNull();
    expect(indentAt([block("text", "a")], 0, 1)).toBeNull();
  });
});

describe("pasteAt", () => {
  it("splits pasted lines into lines of their own", () => {
    const edit = pasteAt([block("text", "")], 0, 0, 0, "# Agenda\n- one\n- [ ] two");
    expect(md(edit?.blocks)).toBe("# Agenda\n- one\n- [ ] two");
    expect(edit?.focus).toEqual({ index: 2, caret: 3 });
  });

  it("leaves a single line to the browser", () => {
    expect(pasteAt([block("text", "")], 0, 0, 0, "one line")).toBeNull();
  });

  it("keeps the text around the caret", () => {
    const edit = pasteAt([block("bullet", "ab")], 0, 1, 1, "X\nY");
    expect(md(edit?.blocks)).toBe("- aX\nYb");
  });
});

describe("notesSpot", () => {
  it("uses the empty line under the Notes heading", () => {
    const blocks = [block("heading", "Agenda"), block("bullet"), block("heading", "Notes")];
    blocks.push(block("bullet"));
    const edit = notesSpot(blocks, "Notes");
    expect(edit.focus).toEqual({ index: 3, caret: 0 });
    expect(edit.blocks).toHaveLength(4);
  });

  it("adds a bullet at the end of a full Notes section", () => {
    const edit = notesSpot(
      [block("heading", "Notes"), block("bullet", "x"), block("heading", "Later")],
      "Notes",
    );
    expect(md(edit.blocks)).toBe("# Notes\n- x\n-\n# Later");
    expect(edit.focus.index).toBe(2);
  });

  it("adds the heading when there is none", () => {
    const edit = notesSpot([block("text", "")], "Notes");
    expect(md(edit.blocks)).toBe("# Notes\n-");
  });
});

describe("Enter over a selection", () => {
  it("replaces the selected text", () => {
    const edit = splitAt([block("bullet", "buy old milk")], 0, 4, 8);
    expect(edit?.blocks.map((b) => b.text)).toEqual(["buy ", "milk"]);
    expect(edit?.focus).toEqual({ index: 1, caret: 0 });
  });

  it("replaces a whole line, or its start", () => {
    expect(splitAt([block("bullet", "abc")], 0, 0, 3)?.blocks.map((b) => b.text)).toEqual(["", ""]);
    expect(splitAt([block("text", "abc")], 0, 0, 1)?.blocks.map((b) => b.text)).toEqual(["", "bc"]);
  });
});
