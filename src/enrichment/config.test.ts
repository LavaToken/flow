// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseDotenv, providerConfigFromLlmEnv } from "./config";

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
    expect(() => providerConfigFromLlmEnv({ env: {}, dotenv: null })).toThrow(/FLOW_LLM_MODEL/);
  });

  it("lets the Anthropic SDK run in the webview and falls back to ANTHROPIC_API_KEY", () => {
    expect(
      providerConfigFromLlmEnv({
        env: { ANTHROPIC_API_KEY: "sk-ant" },
        dotenv: "FLOW_LLM_PROVIDER=anthropic\n",
      }),
    ).toMatchObject({ provider: "anthropic", apiKey: "sk-ant", dangerouslyAllowBrowser: true });
  });

  it("prefers FLOW_LLM_API_KEY for Anthropic", () => {
    expect(
      providerConfigFromLlmEnv({
        env: { ANTHROPIC_API_KEY: "a", FLOW_LLM_API_KEY: "b", FLOW_LLM_PROVIDER: "anthropic" },
        dotenv: null,
      }),
    ).toMatchObject({ apiKey: "b" });
  });
});
