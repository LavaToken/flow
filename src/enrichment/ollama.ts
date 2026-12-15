/** Ollama's default address. Its OpenAI-compatible API is under /v1. */
export const OLLAMA_URL = "http://localhost:11434";

/** Tried in order when picking a model; otherwise the first chat model wins. */
const PREFERRED = ["llama3.2", "llama3.1", "qwen3", "qwen2.5", "gemma3", "mistral"];

interface TagsResponse {
  models?: { name?: unknown }[];
}

/**
 * Asks a local Ollama which models are installed (`GET /api/tags`).
 * Returns null when Ollama isn't running or doesn't answer in time.
 */
export async function detectOllama(
  fetchFn: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i),
  { url = OLLAMA_URL, timeoutMs = 2_000 }: { url?: string; timeoutMs?: number } = {},
): Promise<{ models: string[] } | null> {
  try {
    const response = await fetchFn(`${url}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as TagsResponse;
    const models = (data.models ?? [])
      .map((m) => m.name)
      .filter((name): name is string => typeof name === "string" && name.length > 0);
    return { models };
  } catch {
    return null;
  }
}

/** Picks a chat model from Ollama's list, skipping embedding models. Null if none fit. */
export function pickOllamaModel(models: string[]): string | null {
  const chat = models.filter((m) => !/embed/i.test(m));
  const base = (m: string) => m.split(":")[0] ?? m;
  for (const want of PREFERRED) {
    const hit = chat.find((m) => base(m) === want);
    if (hit) return hit;
  }
  return chat[0] ?? null;
}
