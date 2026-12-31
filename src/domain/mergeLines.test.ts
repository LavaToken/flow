import { describe, expect, it } from "vitest";
import { mergeLines } from "./mergeLines";

const BASE = "# Agenda\n- budget\n- hiring";

describe("mergeLines", () => {
  it.each([
    ["only mine changed", BASE + "\n- mine", BASE, BASE + "\n- mine"],
    ["only theirs changed", BASE, BASE + "\n- theirs", BASE + "\n- theirs"],
    ["the same change", BASE + "\n- both", BASE + "\n- both", BASE + "\n- both"],
    ["both appended", BASE + "\n- mine", BASE + "\n- theirs", BASE + "\n- mine\n- theirs"],
    [
      "one edits the last line while the other appends",
      "# Agenda\n- budget\n- hiring plan",
      BASE + "\n- theirs",
      "# Agenda\n- budget\n- hiring plan\n- theirs",
    ],
    [
      "one removes, the other appends",
      "# Agenda\n- hiring",
      BASE + "\n- x",
      "# Agenda\n- hiring\n- x",
    ],
    [
      "both edit one line: both versions stay",
      "# Agenda\n- budget 2027\n- hiring",
      "# Agenda\n- budget cuts\n- hiring",
      "# Agenda\n- budget 2027\n- budget cuts\n- hiring",
    ],
    [
      "edits far apart",
      "# Plan\n- budget\n- hiring",
      "# Agenda\n- budget\n- hiring!",
      "# Plan\n- budget\n- hiring!",
    ],
  ])("%s", (_, mine, theirs, merged) => {
    expect(mergeLines(BASE, mine, theirs)).toBe(merged);
  });

  it("makes one line of a checkbox ticked on one side and reworded on the other", () => {
    const base = "- [ ] send deck fri <!-- flow:n1 -->\n- x";
    const reworded = "- [ ] send slides fri <!-- flow:n1 -->\n- x";
    const ticked = "- [x] send deck fri <!-- flow:n1 -->\n- x";
    const both = "- [x] send slides fri <!-- flow:n1 -->\n- x";
    expect(mergeLines(base, reworded, ticked)).toBe(both);
    expect(mergeLines(base, ticked, reworded)).toBe(both);
  });

  it("keeps both wordings when a checkbox was reworded twice, and an edit over a delete", () => {
    expect(mergeLines("- [ ] a", "- [ ] b", "- [x] c")).toBe("- [ ] b\n- [x] c");
    expect(mergeLines("a\nb", "a\nb!", "a")).toBe("a\nb!");
  });

  it("never drops a line either side added", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 3000; round++) {
      const base = Array.from({ length: random(6) }, () => `b${random(4)}`);
      const edit = (who: string) => {
        const lines = [...base];
        for (let k = random(4); k >= 0; k--) {
          lines.splice(random(lines.length + 1), random(3) === 0 ? 1 : 0, `${who}${round}.${k}`);
        }
        return lines;
      };
      const [mine, theirs] = [edit("m"), edit("t")];
      const merged = mergeLines(base.join("\n"), mine.join("\n"), theirs.join("\n")).split("\n");
      const own = [...mine, ...theirs].filter((l) => !l.startsWith("b"));
      expect(merged).toEqual(expect.arrayContaining(own));
    }
  });

  it("is stable when merged twice", () => {
    const once = mergeLines(BASE, BASE + "\n- mine", BASE + "\n- theirs");
    expect(mergeLines(BASE, once, once)).toBe(once);
  });

  it("keeps repeated lines", () => {
    expect(mergeLines("a", "a\n\nb", "a\n\nc")).toBe("a\n\nb\nc");
  });
});
