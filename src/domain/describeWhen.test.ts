import { describe, expect, it } from "vitest";
import { describeReminderAt, describeWhen } from "./describeWhen";
import type { When } from "./parser";

const TZ = "America/Los_Angeles";
const NOW = new Date("2026-12-10T18:00:00.000Z"); // Thu, 10:00
const when = (due: string | null, rest: Partial<When> = {}): When => ({
  due,
  due_confidence: due === null ? "none" : "exact",
  recurrence: null,
  remind_before: null,
  ...rest,
});
const say = (w: When) => describeWhen(w, NOW, TZ, "en-US")?.replace(/\u202f/g, " ");

describe("describeWhen", () => {
  it("names the day the way people do", () => {
    expect(say(when("2026-12-11T01:00:00.000Z"))).toBe("Today 5:00 PM");
    expect(say(when("2026-12-11T17:00:00.000Z"))).toBe("Tomorrow 9:00 AM");
    expect(say(when("2026-12-14T17:00:00.000Z", { due_confidence: "fuzzy" }))).toBe("Monday");
    expect(say(when("2027-01-15T17:00:00.000Z", { due_confidence: "fuzzy" }))).toBe("Fri, Jan 15");
    expect(say(when(null))).toBeUndefined();
  });

  it("adds an early reminder and a repeat", () => {
    const due = "2026-12-11T17:00:00.000Z";
    expect(say(when(due, { remind_before: 120 }))).toBe("Tomorrow 9:00 AM, reminder 7:00 AM");
    expect(say(when(due, { remind_before: 1440 }))).toBe("Tomorrow 9:00 AM, reminder 1 day before");
    expect(say(when(due, { recurrence: "daily" }))).toBe("Every day, from Tomorrow 9:00 AM");
  });

  it("says when a reminder goes out", () => {
    const at = new Date("2026-12-11T16:30:00.000Z");
    expect(describeReminderAt(at, NOW, TZ, "en-US").replace(/\u202f/g, " ")).toBe(
      "Reminds you Tomorrow 8:30 AM",
    );
  });
});
