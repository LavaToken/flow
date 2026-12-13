/** Provider-neutral chat completion request. */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  /** JSON Schema the reply must match. Providers enforce it where they can. */
  schema: { name: string; schema: Record<string, unknown> };
  signal?: AbortSignal;
}

/**
 * Anything that can turn messages into a JSON string. Implementations throw
 * `ProviderError` for transport/HTTP problems; they never validate content.
 */
export interface LlmProvider {
  complete(request: CompletionRequest): Promise<string>;
}

export class ProviderError extends Error {
  readonly status: number | undefined;

  constructor(message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "ProviderError";
    this.status = options.status;
  }
}
