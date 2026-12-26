import type { AnthropicConfig } from "./anthropic";
import { DEFAULT_ANTHROPIC_MODEL } from "./anthropicModel";
import { createAppleProvider, type AppleConfig, type AppleRespond } from "./apple";
import { createOpenAICompatibleProvider, type OpenAICompatibleConfig } from "./openaiCompatible";
import { ProviderError, type LlmProvider } from "./provider";

export type ProviderConfig =
  | ({ provider: "openai-compatible" } & OpenAICompatibleConfig)
  | ({ provider: "anthropic" } & AnthropicConfig)
  | ({ provider: "apple" } & Omit<AppleConfig, "respond">);

export const PROVIDER_NAMES = ["apple", "openai-compatible", "anthropic"] as const;

/** Native pieces some providers need; the app passes them in, the CLI has none. */
export interface ProviderDeps {
  /** Apple's on-device model (src-tauri/src/apple_llm.rs). */
  appleRespond?: AppleRespond;
}

/**
 * Claude, with the Anthropic SDK (most of the LLM code by size) loaded only when
 * this provider is chosen. Loading starts at once, so the first note doesn't wait
 * for it; a failed load is tried again on the next request.
 */
function lazyAnthropicProvider(config: AnthropicConfig): LlmProvider {
  let loaded: Promise<LlmProvider> | null = null;
  const load = () => {
    loaded ??= import("./anthropic").then(
      ({ createAnthropicProvider }) => createAnthropicProvider(config),
      (err: unknown) => {
        loaded = null;
        throw new ProviderError("Could not load the Anthropic SDK", { cause: err });
      },
    );
    return loaded;
  };
  // A failure here is reported by the request that needs the provider.
  load().catch(() => {});
  return { complete: async (request) => (await load()).complete(request) };
}

export function createProvider(config: ProviderConfig, deps: ProviderDeps = {}): LlmProvider {
  const { provider, ...rest } = config;
  switch (provider) {
    case "anthropic":
      return lazyAnthropicProvider(rest as AnthropicConfig);
    case "apple":
      return createAppleProvider({ ...(rest as AppleConfig), respond: deps.appleRespond });
    case "openai-compatible":
      return createOpenAICompatibleProvider(rest as OpenAICompatibleConfig);
  }
}

/** Human-readable "model @ where", for logs. */
export function describeProvider(config: ProviderConfig): string {
  switch (config.provider) {
    case "anthropic":
      return `${config.model ?? DEFAULT_ANTHROPIC_MODEL} @ Anthropic API`;
    case "apple":
      return "Apple on-device model";
    case "openai-compatible":
      return `${config.model} @ ${config.baseUrl}`;
  }
}

/**
 * Reads provider settings from environment variables (used by the CLI;
 * the app will read them from settings in a later milestone).
 *
 *   FLOW_LLM_PROVIDER   openai-compatible (default) | anthropic | apple (the app only:
 *                       Apple's on-device model; the app also picks it when nothing is set)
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

  if (provider === "apple") return { provider, ...timeoutMs };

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
    throw new Error(
      `FLOW_LLM_PROVIDER must be openai-compatible, anthropic or apple, got ${provider}`,
    );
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
