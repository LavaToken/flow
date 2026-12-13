import type { OpenAICompatibleConfig } from "./openaiCompatible";

/**
 * Reads provider settings from environment variables (used by the CLI;
 * the app will read them from settings in a later milestone).
 *
 *   FLOW_LLM_BASE_URL   default http://localhost:11434/v1 (Ollama)
 *   FLOW_LLM_MODEL      required
 *   FLOW_LLM_API_KEY    optional
 *   FLOW_LLM_RESPONSE_FORMAT  json_schema (default) | json_object
 *   FLOW_LLM_TIMEOUT_MS optional
 */
export function configFromEnv(env: Record<string, string | undefined>): OpenAICompatibleConfig {
  const model = env.FLOW_LLM_MODEL?.trim();
  if (!model) throw new Error("FLOW_LLM_MODEL is not set (e.g. FLOW_LLM_MODEL=llama3.2)");

  const format = env.FLOW_LLM_RESPONSE_FORMAT?.trim() || "json_schema";
  if (format !== "json_schema" && format !== "json_object") {
    throw new Error(`FLOW_LLM_RESPONSE_FORMAT must be json_schema or json_object, got ${format}`);
  }

  const config: OpenAICompatibleConfig = {
    baseUrl: env.FLOW_LLM_BASE_URL?.trim() || "http://localhost:11434/v1",
    apiKey: env.FLOW_LLM_API_KEY?.trim() || undefined,
    model,
    responseFormat: format,
  };
  const timeout = Number(env.FLOW_LLM_TIMEOUT_MS);
  if (env.FLOW_LLM_TIMEOUT_MS && Number.isFinite(timeout) && timeout > 0) {
    config.timeoutMs = timeout;
  }
  return config;
}
