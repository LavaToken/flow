// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createAppleProvider,
  describeAppleAvailability,
  flattenTurns,
  toAppleAvailability,
  type AppleRequest,
} from "./apple";
import { createProvider, describeProvider } from "./config";
import { createParseNote } from "./parseNote";
import { SYSTEM_PROMPT } from "./prompt";
import { ProviderError } from "./provider";

const SCHEMA = { name: "s", schema: { type: "object" } };

describe("createAppleProvider", () => {
  it("sends system messages as instructions and the note as the prompt", async () => {
    const respond = vi.fn<(request: AppleRequest) => Promise<string>>(async () => '{"title":"x"}');
    const provider = createAppleProvider({ respond });
    const reply = await provider.complete({
      messages: [
        { role: "system", content: "be brief" },
        { role: "user", content: "buy milk" },
      ],
      schema: SCHEMA,
    });
    expect(reply).toBe('{"title":"x"}');
    expect(respond).toHaveBeenCalledWith({
      instructions: "be brief",
      prompt: "buy milk",
      schema: { type: "object" },
    });
  });

  it("writes a retry out as one prompt", () => {
    expect(
      flattenTurns([
        { role: "system", content: "s" },
        { role: "user", content: "buy milk" },
        { role: "assistant", content: "{bad" },
        { role: "user", content: "That reply was invalid." },
      ]),
    ).toBe("buy milk\n\nYour previous reply: {bad\n\nThat reply was invalid.");
  });

  it("turns native failures into ProviderError", async () => {
    const provider = createAppleProvider({
      respond: () => Promise.reject(new Error("Apple's model declined the note (guardrail)")),
    });
    const done = provider.complete({ messages: [{ role: "user", content: "x" }], schema: SCHEMA });
    await expect(done).rejects.toBeInstanceOf(ProviderError);
    await expect(done).rejects.toThrow("guardrail");
  });

  it("fails outside the app, where there is no native bridge", async () => {
    const provider = createProvider({ provider: "apple" });
    await expect(
      provider.complete({ messages: [{ role: "user", content: "x" }], schema: SCHEMA }),
    ).rejects.toThrow("only runs inside the flow app");
  });

  it("times out", async () => {
    vi.useFakeTimers();
    try {
      const provider = createAppleProvider({ respond: () => new Promise(() => {}), timeoutMs: 50 });
      const done = provider.complete({
        messages: [{ role: "user", content: "x" }],
        schema: SCHEMA,
      });
      const check = expect(done).rejects.toThrow("timed out after 50 ms");
      await vi.advanceTimersByTimeAsync(60);
      await check;
    } finally {
      vi.useRealTimers();
    }
  });

  it("drives parse_note end to end with the app's bridge", async () => {
    const respond = vi.fn<(request: AppleRequest) => Promise<string>>(async () =>
      JSON.stringify({ title: "Call Jordan", domain: "career", meridiem: "pm" }),
    );
    const parseNote = createParseNote(
      createProvider({ provider: "apple" }, { appleRespond: respond }),
    );
    const result = await parseNote(
      "call jordan at 3:30 tomorrow",
      new Date("2026-12-15T10:00:00Z"),
      "UTC",
    );
    expect(result).toMatchObject({ ok: true, note: { title: "Call Jordan", domain: "career" } });
    expect(respond.mock.calls[0]?.[0].instructions).toBe(SYSTEM_PROMPT);
    expect(respond.mock.calls[0]?.[0].schema).toMatchObject({
      required: ["title", "domain", "meridiem"],
    });
  });
});

describe("availability", () => {
  it("maps unknown values to unknown", () => {
    expect(toAppleAvailability("available")).toBe("available");
    expect(toAppleAvailability("something new")).toBe("unknown");
    expect(toAppleAvailability(undefined)).toBe("unknown");
  });

  it("explains each problem, and nothing when available", () => {
    expect(describeAppleAvailability("available")).toBeNull();
    expect(describeAppleAvailability("apple_intelligence_not_enabled")).toMatch(/System Settings/);
    expect(describeAppleAvailability("device_not_eligible")).toMatch(/Apple silicon/);
  });

  it("describes the provider for logs", () => {
    expect(describeProvider({ provider: "apple" })).toBe("Apple on-device model");
  });
});
