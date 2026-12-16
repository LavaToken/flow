import { describe, expect, it } from "vitest";
import { buildMessages, buildRetryMessages, notePrompt, SYSTEM_PROMPT } from "./prompt";

describe("prompt", () => {
  it("quotes the note in the user turn with the title reminder", () => {
    expect(buildMessages("gym tomorrow at 6")).toEqual([
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content:
          'Note: "gym tomorrow at 6"\nThe title must start with a verb, keep the whole task and leave out every date and time.',
      },
    ]);
  });

  it("keeps the quoted note first on a retry", () => {
    const retry = buildRetryMessages(buildMessages("buy milk"), "{bad", "not valid JSON");
    expect(retry[1]?.content).toBe(notePrompt("buy milk"));
    expect(retry.at(-1)?.content).toContain("not valid JSON");
  });
});
