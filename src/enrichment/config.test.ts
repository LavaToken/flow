// @vitest-environment node
import { describe, expect, it } from "vitest";
import { findOverrides, parseDotenv, providerConfigFromLlmEnv } from "./config";

describe("parseDotenv", () => {
  it("reads keys, skips comments and junk, strips quotes and trailing comments", () => {
    const text = [
      "# comment",
      "FLOW_LLM_MODEL=llama3.2",
      "Ollama: ollama pull llama3.2",
      "export FLOW_LLM_BASE_URL = http://localhost:11434/v1  # local",
      `FLOW_LLM_API_KEY="sk # not a comment"`,
      "EMPTY=",
      "",
    ].join("\n");
    expect(parseDotenv(text)).toEqual({
      FLOW_LLM_MODEL: "llama3.2",
      FLOW_LLM_BASE_URL: "http://localhost:11434/v1",
      FLOW_LLM_API_KEY: "sk # not a comment",
      EMPTY: "",
    });
  });
});

describe("providerConfigFromLlmEnv", () => {
  it("builds the same config the CLI would, env winning over .env.local", () => {
    expect(
      providerConfigFromLlmEnv({
        env: { FLOW_LLM_MODEL: "qwen3" },
        dotenv: "FLOW_LLM_MODEL=llama3.2\nFLOW_LLM_BASE_URL=http://localhost:1234/v1\n",
        settings: null,
        api_keys: {},
      }),
    ).toEqual({
      provider: "openai-compatible",
      baseUrl: "http://localhost:1234/v1",
      apiKey: undefined,
      model: "qwen3",
      responseFormat: "json_schema",
    });
  });

  it("throws when nothing is configured", () => {
    expect(() =>
      providerConfigFromLlmEnv({ env: {}, dotenv: null, settings: null, api_keys: {} }),
    ).toThrow(/FLOW_LLM_MODEL/);
  });

  it("lets the Anthropic SDK run in the webview and falls back to ANTHROPIC_API_KEY", () => {
    expect(
      providerConfigFromLlmEnv({
        env: { ANTHROPIC_API_KEY: "sk-ant" },
        dotenv: "FLOW_LLM_PROVIDER=anthropic\n",
        settings: null,
        api_keys: {},
      }),
    ).toMatchObject({ provider: "anthropic", apiKey: "sk-ant", dangerouslyAllowBrowser: true });
  });

  it("prefers FLOW_LLM_API_KEY for Anthropic", () => {
    expect(
      providerConfigFromLlmEnv({
        env: { ANTHROPIC_API_KEY: "a", FLOW_LLM_API_KEY: "b", FLOW_LLM_PROVIDER: "anthropic" },
        dotenv: null,
        settings: null,
        api_keys: {},
      }),
    ).toMatchObject({ apiKey: "b" });
  });

  it("reads settings.json, with .env.local and env vars overriding it", () => {
    const settings = JSON.stringify({
      llm: { base_url: "http://localhost:11434/v1", model: "llama3.2:latest", timeout_ms: 5000 },
    });
    expect(providerConfigFromLlmEnv({ env: {}, dotenv: null, settings, api_keys: {} })).toEqual({
      provider: "openai-compatible",
      baseUrl: "http://localhost:11434/v1",
      apiKey: undefined,
      model: "llama3.2:latest",
      responseFormat: "json_schema",
      timeoutMs: 5000,
    });
    expect(
      providerConfigFromLlmEnv({
        env: { FLOW_LLM_MODEL: "from-env" },
        dotenv: "FLOW_LLM_BASE_URL=http://localhost:1234/v1",
        settings,
        api_keys: {},
      }),
    ).toMatchObject({ baseUrl: "http://localhost:1234/v1", model: "from-env", timeoutMs: 5000 });
  });

  it("rejects an invalid settings.json", () => {
    expect(() =>
      providerConfigFromLlmEnv({ env: {}, dotenv: null, settings: "{", api_keys: {} }),
    ).toThrow("settings.json is not valid JSON");
  });

  it("uses the keychain key for the configured provider, below env and .env.local", () => {
    const settings = JSON.stringify({ llm: { provider: "anthropic" } });
    const api_keys = { anthropic: "from-keychain", "openai-compatible": "other" };
    expect(providerConfigFromLlmEnv({ env: {}, dotenv: null, settings, api_keys })).toMatchObject({
      provider: "anthropic",
      apiKey: "from-keychain",
    });
    expect(
      providerConfigFromLlmEnv({
        env: {},
        dotenv: "ANTHROPIC_API_KEY=from-dotenv",
        settings,
        api_keys,
      }),
    ).toMatchObject({ apiKey: "from-dotenv" });
    expect(
      providerConfigFromLlmEnv({
        env: { FLOW_LLM_PROVIDER: "openai-compatible", FLOW_LLM_MODEL: "gpt" },
        dotenv: null,
        settings,
        api_keys,
      }),
    ).toMatchObject({ provider: "openai-compatible", apiKey: "other" });
  });
});

describe("findOverrides", () => {
  it("reports which fields .env.local and env vars override, env first", () => {
    expect(
      findOverrides(
        {
          env: { FLOW_LLM_MODEL: "a", ANTHROPIC_API_KEY: "k" },
          dotenv: "FLOW_LLM_MODEL=b\nFLOW_LLM_BASE_URL=http://x\nFLOW_LLM_PROVIDER=\n",
        },
        "openai-compatible",
      ),
    ).toEqual({
      model: { source: "env", variable: "FLOW_LLM_MODEL" },
      base_url: { source: "dotenv", variable: "FLOW_LLM_BASE_URL" },
    });
  });

  it("counts ANTHROPIC_API_KEY only for Anthropic", () => {
    expect(findOverrides({ env: { ANTHROPIC_API_KEY: "k" }, dotenv: null }, "anthropic")).toEqual({
      api_key: { source: "env", variable: "ANTHROPIC_API_KEY" },
    });
  });
});
