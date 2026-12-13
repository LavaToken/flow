// @vitest-environment node
import { describe, expect, it } from "vitest";
import { configFromEnv } from "./config";

describe("configFromEnv", () => {
  it("defaults to a local Ollama endpoint", () => {
    expect(configFromEnv({ FLOW_LLM_MODEL: "llama3.2" })).toEqual({
      baseUrl: "http://localhost:11434/v1",
      apiKey: undefined,
      model: "llama3.2",
      responseFormat: "json_schema",
    });
  });

  it("reads every setting", () => {
    expect(
      configFromEnv({
        FLOW_LLM_BASE_URL: "https://openrouter.ai/api/v1",
        FLOW_LLM_API_KEY: "key",
        FLOW_LLM_MODEL: "openai/gpt-4o-mini",
        FLOW_LLM_RESPONSE_FORMAT: "json_object",
        FLOW_LLM_TIMEOUT_MS: "5000",
      }),
    ).toEqual({
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "key",
      model: "openai/gpt-4o-mini",
      responseFormat: "json_object",
      timeoutMs: 5000,
    });
  });

  it("requires a model", () => {
    expect(() => configFromEnv({})).toThrow(/FLOW_LLM_MODEL/);
  });

  it("rejects an unknown response format", () => {
    expect(() => configFromEnv({ FLOW_LLM_MODEL: "m", FLOW_LLM_RESPONSE_FORMAT: "xml" })).toThrow(
      /json_schema or json_object/,
    );
  });
});
