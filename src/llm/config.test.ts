// @vitest-environment node
import { describe, expect, it } from "vitest";
import { configFromEnv, describeProvider } from "./config";

describe("configFromEnv", () => {
  it("defaults to a local Ollama endpoint", () => {
    expect(configFromEnv({ FLOW_LLM_MODEL: "llama3.2" })).toEqual({
      provider: "openai-compatible",
      baseUrl: "http://localhost:11434/v1",
      apiKey: undefined,
      model: "llama3.2",
      responseFormat: "json_schema",
    });
  });

  it("reads every OpenAI-compatible setting", () => {
    expect(
      configFromEnv({
        FLOW_LLM_BASE_URL: "https://openrouter.ai/api/v1",
        FLOW_LLM_API_KEY: "key",
        FLOW_LLM_MODEL: "openai/gpt-4o-mini",
        FLOW_LLM_RESPONSE_FORMAT: "json_object",
        FLOW_LLM_TIMEOUT_MS: "5000",
      }),
    ).toEqual({
      provider: "openai-compatible",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "key",
      model: "openai/gpt-4o-mini",
      responseFormat: "json_object",
      timeoutMs: 5000,
    });
  });

  it("requires a model for OpenAI-compatible endpoints", () => {
    expect(() => configFromEnv({})).toThrow(/FLOW_LLM_MODEL/);
  });

  it("rejects an unknown response format", () => {
    expect(() => configFromEnv({ FLOW_LLM_MODEL: "m", FLOW_LLM_RESPONSE_FORMAT: "xml" })).toThrow(
      /json_schema or json_object/,
    );
  });

  it("configures Claude with defaults and no key (SDK finds credentials)", () => {
    const config = configFromEnv({ FLOW_LLM_PROVIDER: "anthropic" });
    expect(config).toEqual({ provider: "anthropic", model: "claude-opus-5-5", effort: "low" });
    expect(describeProvider(config)).toBe("claude-opus-5-5 @ Anthropic API");
  });

  it("reads Claude overrides", () => {
    expect(
      configFromEnv({
        FLOW_LLM_PROVIDER: "anthropic",
        FLOW_LLM_MODEL: "claude-haiku-5-5",
        FLOW_LLM_API_KEY: "sk-ant-test",
        FLOW_LLM_EFFORT: "medium",
      }),
    ).toEqual({
      provider: "anthropic",
      apiKey: "sk-ant-test",
      model: "claude-haiku-5-5",
      effort: "medium",
    });
  });

  it("configures Apple's on-device model, which needs no model or key", () => {
    expect(configFromEnv({ FLOW_LLM_PROVIDER: "apple" })).toEqual({ provider: "apple" });
    expect(configFromEnv({ FLOW_LLM_PROVIDER: "apple", FLOW_LLM_TIMEOUT_MS: "5000" })).toEqual({
      provider: "apple",
      timeoutMs: 5000,
    });
  });

  it("rejects an unknown provider or effort", () => {
    expect(() => configFromEnv({ FLOW_LLM_PROVIDER: "gemini" })).toThrow(/FLOW_LLM_PROVIDER/);
    expect(() => configFromEnv({ FLOW_LLM_PROVIDER: "anthropic", FLOW_LLM_EFFORT: "max" })).toThrow(
      /FLOW_LLM_EFFORT/,
    );
  });
});
