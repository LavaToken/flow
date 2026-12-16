import { ProviderError, type CompletionRequest, type LlmProvider } from "./provider";

/** What Apple's on-device model reports about itself (see src-tauri/src/apple_llm.rs). */
export const APPLE_AVAILABILITY = [
  "available",
  "device_not_eligible",
  "apple_intelligence_not_enabled",
  "model_not_ready",
  "unsupported_os",
  "unsupported_platform",
  "unknown",
] as const;
export type AppleAvailability = (typeof APPLE_AVAILABILITY)[number];

/** One guided generation: system instructions, a prompt and the reply's JSON Schema. */
export interface AppleRequest {
  instructions: string;
  prompt: string;
  schema: Record<string, unknown>;
}

/**
 * The native side, passed in so this module never imports Tauri. In the app
 * it is `invoke("apple_llm_respond", …)`; it rejects with a message on failure.
 */
export type AppleRespond = (request: AppleRequest) => Promise<string>;

export interface AppleConfig {
  /** Missing outside the app (e.g. the CLI); every request then fails. */
  respond?: AppleRespond | undefined;
  /** Default 30 000 ms. */
  timeoutMs?: number;
}

/** Turns anything the native side reports into a known status. */
export function toAppleAvailability(value: unknown): AppleAvailability {
  return APPLE_AVAILABILITY.find((s) => s === value) ?? "unknown";
}

/** A sentence for the user explaining why the model can't run, or null when it can. */
export function describeAppleAvailability(status: AppleAvailability): string | null {
  switch (status) {
    case "available":
      return null;
    case "apple_intelligence_not_enabled":
      return "Apple Intelligence is turned off. Turn it on in System Settings → Apple Intelligence & Siri.";
    case "model_not_ready":
      return "Apple Intelligence is still downloading its model. Notes will be sorted once it's ready.";
    case "device_not_eligible":
      return "This Mac doesn't support Apple Intelligence (it needs Apple silicon).";
    case "unsupported_os":
      return "Apple's on-device model needs macOS 26 or later.";
    case "unsupported_platform":
      return "Apple's on-device model is only available on a Mac.";
    case "unknown":
      return "Apple's on-device model isn't available right now.";
  }
}

/**
 * The conversation as one prompt. The first user turn is the note; a retry
 * (assistant reply + correction) is written out after it, since each request
 * starts a fresh on-device session.
 */
export function flattenTurns(messages: CompletionRequest["messages"]): string {
  const turns = messages.filter((m) => m.role !== "system");
  if (turns.length === 1 && turns[0]) return turns[0].content;
  return turns
    .map((m) => (m.role === "user" ? m.content : `Your previous reply: ${m.content}`))
    .join("\n\n");
}

/** Apple's on-device model (Foundation Models) through the app's native bridge. */
export function createAppleProvider(config: AppleConfig = {}): LlmProvider {
  const timeoutMs = config.timeoutMs ?? 30_000;

  return {
    async complete({ messages, schema, signal }: CompletionRequest) {
      const respond = config.respond;
      if (!respond) {
        throw new ProviderError("Apple's on-device model only runs inside the flow app on a Mac");
      }
      const instructions = messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n\n");
      const request: AppleRequest = {
        instructions,
        prompt: flattenTurns(messages),
        schema: schema.schema,
      };

      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new ProviderError(`Request timed out after ${timeoutMs} ms`));
        }, timeoutMs);
        signal?.addEventListener("abort", () => {
          reject(new ProviderError("Request was cancelled"));
        });
      });
      try {
        return await Promise.race([respond(request), stop]);
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        const message = err instanceof Error ? err.message : String(err);
        throw new ProviderError(message || "Apple's on-device model failed", { cause: err });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
