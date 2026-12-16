import { describe, expect, it } from "vitest";
import { stripDateFromTitle } from "./title";

describe("stripDateFromTitle", () => {
  it.each([
    ["Call Jordan Reyes tomorrow at 3:30", "tomorrow 3:30", "Call Jordan Reyes"],
    ["Go to the gym tomorrow at 6", "tomorrow at 6", "Go to the gym"],
    ["Finish CS161 pset 6 by sunday 11:59pm", "sunday 11:59pm", "Finish CS161 pset 6"],
    ["Dinner with Taylor Friday", "friday at 7", "Dinner with Taylor"],
    ["Email Prof Okafor about extension, due fri", "fri", "Email Prof Okafor about extension"],
    ["Finish essay by Friday for English", "friday", "Finish essay for English"],
  ])("%s − %s → %s", (title, date, expected) => {
    expect(stripDateFromTitle(title, date)).toBe(expected);
  });

  it("leaves titles without the date alone", () => {
    expect(stripDateFromTitle("Ask Maya how much money I owe", undefined)).toBe(
      "Ask Maya how much money I owe",
    );
    expect(stripDateFromTitle("Call mom", "tomorrow 3pm")).toBe("Call mom");
    expect(stripDateFromTitle("Read chapter 6", "at 6")).toBe("Read chapter 6");
  });

  it("never empties a title", () => {
    expect(stripDateFromTitle("Tomorrow", "tomorrow")).toBe("Tomorrow");
  });
});
