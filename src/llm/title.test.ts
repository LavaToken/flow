import { describe, expect, it } from "vitest";
import { readWhen } from "./dates";
import { plainTitle, readText, stripDateFromTitle } from "./title";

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

describe("titles that hold date-like words", () => {
  const NOW = new Date("2026-12-10T18:00:00Z");
  const read = (text: string) => readWhen(text, NOW, "America/Los_Angeles");

  it.each([
    ["Buy sun cream", "buy sun cream sunday"],
    ["Watch Friday Night Lights", "watch friday night lights friday"],
    ["Read chapters 3 to 5", "read chapters 3 to 5 by 5pm"],
  ])("keeps %j whole", (title, text) => {
    const { matched_text, keep } = read(text);
    expect(stripDateFromTitle(title, matched_text, keep)).toBe(title);
  });

  it.each([
    ["remind me 30 minutes in advance next tuesday at 9am to email Sam", "Email Sam"],
    ["turn in homework tomorrow 9am, remind me at 7am", "Turn in homework"],
    ["remind me to call mom at 5pm", "Call mom"],
    ["take vitamins every day", "Take vitamins"],
    ["buy sun cream sunday", "Buy sun cream"],
  ])("plainTitle of %j is %j", (text, title) => {
    expect(plainTitle(read(text))).toBe(title);
  });
});

describe("titles without a model", () => {
  it.each([
    ["water plants every 2 weeks", "Water plants"],
    ["renew passport a week before jan 20", "Renew passport"],
    ["the 1st of every month pay rent", "Pay rent"],
    ["quiz 1/15", "Quiz"],
  ])("%s", (text, title) => {
    const now = new Date("2026-12-28T18:00:00Z");
    expect(readText(text, now, "America/Los_Angeles").title).toBe(title);
  });
});
