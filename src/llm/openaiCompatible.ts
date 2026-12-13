import { ProviderError, type CompletionRequest, type LlmProvider } from "./provider";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface OpenAICompatibleConfig {
  /** e.g. http://localhost:11434/v1 (Ollama), http://localhost:1234/v1 (LM Studio),
   *  https://openrouter.ai/api/v1, https://api.openai.com/v1 */
  baseUrl: string;
  /** Optional for local servers. Sent as a Bearer token. */
  apiKey?: string | undefined;
  model: string;
  /** Default 30 000 ms. */
  timeoutMs?: number;
  /**
   * How to ask for JSON. `json_schema` (default) uses structured outputs;
   * `json_object` is a fallback for servers that only support JSON mode.
   */
  responseFormat?: "json_schema" | "json_object";
  /** Injected for tests, or Tauri's HTTP plugin in the app. Defaults to global fetch. */
  fetch?: FetchLike;
}

interface ChatCompletionResponse {
  choices?: { message?: { content?: unknown; refusal?: unknown } }[];
}

/** Talks to any server that implements OpenAI's POST /chat/completions. */
export function createOpenAICompatibleProvider(config: OpenAICompatibleConfig): LlmProvider {
  const url = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const doFetch: FetchLike = config.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = config.timeoutMs ?? 30_000;

  return {
    async complete({ messages, schema, signal }: CompletionRequest) {
      const response_format =
        config.responseFormat === "json_object"
          ? { type: "json_object" }
          : { type: "json_schema", json_schema: { ...schema, strict: true } };

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

      const timeout = AbortSignal.timeout(timeoutMs);
      let response: Response;
      try {
        response = await doFetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({ model: config.model, messages, response_format, temperature: 0 }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        const timedOut = timeout.aborted;
        throw new ProviderError(
          timedOut ? `Request timed out after ${timeoutMs} ms` : `Request failed: ${describe(err)}`,
          { cause: err },
        );
      }

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new ProviderError(`HTTP ${response.status}: ${body.slice(0, 500)}`, {
          status: response.status,
        });
      }

      let data: ChatCompletionResponse;
      try {
        data = (await response.json()) as ChatCompletionResponse;
      } catch (err) {
        throw new ProviderError("Response body is not JSON", { cause: err });
      }

      const message = data.choices?.[0]?.message;
      if (typeof message?.refusal === "string" && message.refusal) {
        throw new ProviderError(`Model refused: ${message.refusal}`);
      }
      if (typeof message?.content !== "string") {
        throw new ProviderError("Response has no message content");
      }
      return message.content;
    },
  };
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
