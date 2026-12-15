// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseSettings, serializeSettings, settingsToEnv } from "./settings";

describe("parseSettings", () => {
  it("accepts an empty file object and a full llm section", () => {
    expect(parseSettings("{}")).toEqual({});
    const full = {
      llm: {
        provider: "anthropic",
        base_url: "https://example.com/v1",
        model: "m",
        response_format: "json_object",
        timeout_ms: 1000,
        effort: "high",
      },
    };
    expect(parseSettings(JSON.stringify(full))).toEqual(full);
  });

  it.each([
    ["{", /not valid JSON/],
    [`{"llm":{"provider":"gemini"}}`, /llm\.provider/],
    [`{"llm":{"base_url":"localhost"}}`, /llm\.base_url/],
    [`{"llm":{"timeout_ms":-1}}`, /llm\.timeout_ms/],
    [`{"llm":{"api_key":"sk-..."}}`, /llm/],
    [`{"theme":"dark"}`, /root/],
  ])("rejects %s", (text, error) => {
    expect(() => parseSettings(text)).toThrow(error);
  });
});

describe("settingsToEnv", () => {
  it("maps fields to FLOW_LLM_* names and skips missing ones", () => {
    expect(settingsToEnv({ llm: { model: "llama3.2", timeout_ms: 5000 } })).toEqual({
      FLOW_LLM_MODEL: "llama3.2",
      FLOW_LLM_TIMEOUT_MS: "5000",
    });
    expect(settingsToEnv({})).toEqual({});
  });
});

describe("serializeSettings", () => {
  it("round-trips through parseSettings", () => {
    const settings = { llm: { provider: "openai-compatible" as const, model: "x" } };
    expect(parseSettings(serializeSettings(settings))).toEqual(settings);
  });
});
