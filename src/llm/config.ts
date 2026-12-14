import {
  createAnthropicProvider,
  DEFAULT_ANTHROPIC_MODEL,
  type AnthropicConfig,
} from "./anthropic";
import { createOpenAICompatibleProvider, type OpenAICompatibleConfig } from "./openaiCompatible";
import type { LlmProvider } from "./provider";

export type ProviderConfig =
  | ({ provider: "openai-compatible" } & OpenAICompatibleConfig)
  | ({ provider: "anthropic" } & AnthropicConfig);

export function createProvider(config: ProviderConfig): LlmProvider {
  const { provider, ...rest } = config;
  return provider === "anthropic"
    ? createAnthropicProvider(rest as AnthropicConfig)
    : createOpenAICompatibleProvider(rest as OpenAICompatibleConfig);
}

/** Human-readable "model @ where", for logs. */
export function describeProvider(config: ProviderConfig): string {
  return config.provider === "anthropic"
    ? `${config.model ?? DEFAULT_ANTHROPIC_MODEL} @ Anthropic API`
    : `${config.model} @ ${config.baseUrl}`;
}

/**
 * Reads provider settings from environment variables (used by the CLI;
 * the app will read them from settings in a later milestone).
 *
 *   FLOW_LLM_PROVIDER   openai-compatible (default) | anthropic
 *   FLOW_LLM_MODEL      required for openai-compatible; anthropic defaults to claude-opus-5-5
 *   FLOW_LLM_API_KEY    optional. For anthropic, the SDK otherwise uses ANTHROPIC_API_KEY
 *                       or an `ant auth login` profile.
 *   FLOW_LLM_TIMEOUT_MS optional
 *   openai-compatible only:
 *     FLOW_LLM_BASE_URL         default http://localhost:11434/v1 (Ollama)
 *     FLOW_LLM_RESPONSE_FORMAT  json_schema (default) | json_object
 *   anthropic only:
 *     FLOW_LLM_EFFORT           low (default) | medium | high
 */
export function configFromEnv(env: Record<string, string | undefined>): ProviderConfig {
  const read = (key: string) => env[key]?.trim() || undefined;
  const provider = read("FLOW_LLM_PROVIDER") ?? "openai-compatible";
  const model = read("FLOW_LLM_MODEL");
  const apiKey = read("FLOW_LLM_API_KEY");
  const timeout = Number(read("FLOW_LLM_TIMEOUT_MS"));
  const timeoutMs = Number.isFinite(timeout) && timeout > 0 ? { timeoutMs: timeout } : {};

  if (provider === "anthropic") {
    const effort = read("FLOW_LLM_EFFORT") ?? "low";
    if (effort !== "low" && effort !== "medium" && effort !== "high") {
      throw new Error(`FLOW_LLM_EFFORT must be low, medium or high, got ${effort}`);
    }
    return {
      provider,
      ...(apiKey ? { apiKey } : {}),
      model: model ?? DEFAULT_ANTHROPIC_MODEL,
      effort,
      ...timeoutMs,
    };
  }

  if (provider !== "openai-compatible") {
    throw new Error(`FLOW_LLM_PROVIDER must be openai-compatible or anthropic, got ${provider}`);
  }
  if (!model) throw new Error("FLOW_LLM_MODEL is not set (e.g. FLOW_LLM_MODEL=llama3.2)");

  const format = read("FLOW_LLM_RESPONSE_FORMAT") ?? "json_schema";
  if (format !== "json_schema" && format !== "json_object") {
    throw new Error(`FLOW_LLM_RESPONSE_FORMAT must be json_schema or json_object, got ${format}`);
  }
  return {
    provider,
    baseUrl: read("FLOW_LLM_BASE_URL") ?? "http://localhost:11434/v1",
    apiKey,
    model,
    responseFormat: format,
    ...timeoutMs,
  };
}
