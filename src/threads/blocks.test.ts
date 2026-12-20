import { describe, expect, it } from "vitest";
import {
  applyShortcut,
  block,
  hasContent,
  linkedIds,
  parseBody,
  plainText,
  serializeBlocks,
} from "./blocks";

const shape = (body: string) =>
  parseBody(body).map(({ kind, text, checked, indent, link }) => ({
    kind,
    text,
    checked,
    indent,
    link,
  }));

describe("parseBody / serializeBlocks", () => {
  it("reads headings, bullets, checkboxes, indents and links", () => {
    const body = [
      "# Agenda",
      "- budget",
      "  - Q3 numbers",
      "- [ ] send deck Friday <!-- flow:abc-123 -->",
      "* [x] book room",
      "plain line",
    ].join("\n");
    expect(shape(body)).toEqual([
      { kind: "heading", text: "Agenda", checked: false, indent: 0, link: null },
      { kind: "bullet", text: "budget", checked: false, indent: 0, link: null },
      { kind: "bullet", text: "Q3 numbers", checked: false, indent: 1, link: null },
      { kind: "check", text: "send deck Friday", checked: false, indent: 0, link: "abc-123" },
      { kind: "check", text: "book room", checked: true, indent: 0, link: null },
      { kind: "text", text: "plain line", checked: false, indent: 0, link: null },
    ]);
  });

  it("writes back the same markdown", () => {
    const body = [
      "# Agenda",
      "-",
      "- budget",
      "  - [ ] Q3 <!-- flow:n1 -->",
      "- [x] done",
      "text",
    ].join("\n");
    expect(serializeBlocks(parseBody(body))).toBe(body);
  });

  it("gives an empty body one blank line", () => {
    expect(shape("")).toEqual([{ kind: "text", text: "", checked: false, indent: 0, link: null }]);
    expect(serializeBlocks(parseBody(""))).toBe("");
  });

  it("drops trailing blank lines", () => {
    expect(serializeBlocks([block("bullet", "a"), block("text", ""), block("text", "")])).toBe(
      "- a",
    );
  });
});

describe("applyShortcut", () => {
  it("turns '- ' and '* ' into a bullet", () => {
    expect(applyShortcut(block("text", "- "))).toMatchObject({ kind: "bullet", text: "" });
    expect(applyShortcut(block("text", "* hi"))).toMatchObject({ kind: "bullet", text: "hi" });
  });

  it("turns '[] ', '[ ] ' and '- [ ] ' into a checkbox", () => {
    for (const typed of ["[] ", "[ ] ", "- [ ] "]) {
      expect(applyShortcut(block("text", typed))).toMatchObject({ kind: "check", text: "" });
    }
    expect(applyShortcut(block("bullet", "[] x"))).toMatchObject({ kind: "check", text: "x" });
  });

  it("turns '# ' into a heading", () => {
    expect(applyShortcut(block("text", "# Notes"))).toMatchObject({
      kind: "heading",
      text: "Notes",
    });
  });

  it("leaves other text alone", () => {
    expect(applyShortcut(block("text", "-5 degrees"))).toBeNull();
    expect(applyShortcut(block("text", "#hashtag"))).toBeNull();
    expect(applyShortcut(block("bullet", "- nested?"))).toBeNull();
  });
});

describe("summaries", () => {
  it("counts only what the user wrote as content", () => {
    expect(hasContent("# Agenda\n-\n# Notes\n-")).toBe(false);
    expect(hasContent("")).toBe(false);
    expect(hasContent(null)).toBe(false);
    expect(hasContent("# Agenda\n- budget")).toBe(true);
  });

  it("gives plain text for search and the linked ids", () => {
    const body = "# Agenda\n- budget\n- [ ] deck fri <!-- flow:n9 -->";
    expect(plainText(body)).toBe("Agenda\nbudget\ndeck fri");
    expect(linkedIds(body)).toEqual(["n9"]);
  });
});
