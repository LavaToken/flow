import Anthropic from "@anthropic-ai/sdk";
import { DEFAULT_ANTHROPIC_MODEL } from "./anthropicModel";
import { ProviderError, type CompletionRequest, type LlmProvider } from "./provider";

/** Lets Claude rerun a declined request on another model inside the same call. */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface AnthropicConfig {
  /**
   * Optional. When omitted the SDK finds credentials itself: ANTHROPIC_API_KEY,
   * ANTHROPIC_AUTH_TOKEN, or a profile from `ant auth login`.
   */
  apiKey?: string | undefined;
  /** Override the API host (e.g. a proxy). Defaults to ANTHROPIC_BASE_URL or api.anthropic.com. */
  baseURL?: string;
  /** Default claude-opus-5-5. */
  model?: string;
  /** Default "low": titling and sorting a note needs little reasoning. */
  effort?: "low" | "medium" | "high";
  /** Default 30 000 ms. */
  timeoutMs?: number;
  /** SDK retries for 429/5xx/connection errors. Default 2. */
  maxRetries?: number;
  /** Injected for tests, or Tauri's HTTP plugin in the app. */
  fetch?: typeof fetch;
  /** Must be true to run inside the app's webview (the key stays on the user's machine). */
  dangerouslyAllowBrowser?: boolean;
  /** Pre-built client, for tests. Overrides the connection options above. */
  client?: Anthropic;
}

/** Claude via the official Anthropic SDK, with structured JSON output. */
export function createAnthropicProvider(config: AnthropicConfig = {}): LlmProvider {
  const client =
    config.client ??
    new Anthropic({
      // An explicit key wins over any token found in the environment.
      ...(config.apiKey ? { apiKey: config.apiKey, authToken: null } : {}),
      ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      ...(config.fetch ? { fetch: config.fetch } : {}),
      timeout: config.timeoutMs ?? 30_000,
      maxRetries: config.maxRetries ?? 2,
      dangerouslyAllowBrowser: config.dangerouslyAllowBrowser ?? false,
    });
  const model = config.model ?? DEFAULT_ANTHROPIC_MODEL;
  const effort = config.effort ?? "low";

  return {
    async complete({ messages, schema, signal }: CompletionRequest) {
      // Claude takes the system prompt as a top-level field.
      const system = messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n\n");
      const turns = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await client.beta.messages.create(
          {
            model,
            max_tokens: 4096,
            system,
            messages: turns,
            output_config: { effort, format: { type: "json_schema", schema: schema.schema } },
            betas: [FALLBACK_BETA],
            fallbacks: "default",
          },
          signal ? { signal } : undefined,
        );
      } catch (err) {
        throw toProviderError(err);
      }

      if (response.stop_reason === "refusal") {
        const why = response.stop_details?.explanation ?? response.stop_details?.category;
        throw new ProviderError(`Claude declined the request${why ? `: ${why}` : ""}`);
      }
      if (response.stop_reason === "max_tokens") {
        throw new ProviderError("Claude hit max_tokens before finishing the JSON");
      }

      const text = response.content
        .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
        .map((block) => block.text)
        .join("");
      if (!text) throw new ProviderError("Claude returned no text");
      return text;
    },
  };
}

function toProviderError(err: unknown): ProviderError {
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return new ProviderError("Request to Claude timed out", { cause: err });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new ProviderError(`Could not reach Claude: ${err.message}`, { cause: err });
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return new ProviderError(
      "Claude rejected the credentials (run `ant auth login` or set ANTHROPIC_API_KEY)",
      { status: err.status, cause: err },
    );
  }
  if (err instanceof Anthropic.APIError) {
    return new ProviderError(`Claude API error ${String(err.status)}: ${err.message}`, {
      ...(typeof err.status === "number" ? { status: err.status } : {}),
      cause: err,
    });
  }
  return new ProviderError(err instanceof Error ? err.message : String(err), { cause: err });
}
