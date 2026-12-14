// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createOpenAICompatibleProvider, type FetchLike } from "./openaiCompatible";
import { ProviderError, type CompletionRequest } from "./provider";
import { LLM_OUTPUT_JSON_SCHEMA } from "./schema";

const request: CompletionRequest = {
  messages: [{ role: "user", content: "hi" }],
  schema: LLM_OUTPUT_JSON_SCHEMA,
};

function reply(content: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function fakeFetch(response: Response | (() => Promise<Response>)) {
  const fn = vi.fn<FetchLike>(() =>
    typeof response === "function" ? response() : Promise.resolve(response),
  );
  const body = () => JSON.parse(fn.mock.calls[0]?.[1].body as string) as Record<string, unknown>;
  const headers = () => fn.mock.calls[0]?.[1].headers as Record<string, string>;
  return { fn, body, headers };
}

describe("OpenAI-compatible provider", () => {
  it("POSTs a structured-output chat completion and returns the content", async () => {
    const f = fakeFetch(reply('{"title":"x","domain":"other"}'));
    const provider = createOpenAICompatibleProvider({
      baseUrl: "https://api.openai.com/v1/",
      apiKey: "sk-test",
      model: "gpt-test",
      fetch: f.fn,
    });

    await expect(provider.complete(request)).resolves.toBe('{"title":"x","domain":"other"}');
    expect(f.fn.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/chat/completions");
    expect(f.fn.mock.calls[0]?.[1].method).toBe("POST");
    expect(f.headers().Authorization).toBe("Bearer sk-test");
    expect(f.body()).toEqual({
      model: "gpt-test",
      messages: request.messages,
      temperature: 0,
      response_format: {
        type: "json_schema",
        json_schema: { ...LLM_OUTPUT_JSON_SCHEMA, strict: true },
      },
    });
  });

  it("sends no Authorization header without an API key (Ollama, LM Studio)", async () => {
    const f = fakeFetch(reply("{}"));
    await createOpenAICompatibleProvider({
      baseUrl: "http://localhost:11434/v1",
      model: "llama3.2",
      fetch: f.fn,
    }).complete(request);
    expect(f.fn.mock.calls[0]?.[0]).toBe("http://localhost:11434/v1/chat/completions");
    expect(f.headers()).not.toHaveProperty("Authorization");
  });

  it("can fall back to JSON mode", async () => {
    const f = fakeFetch(reply("{}"));
    await createOpenAICompatibleProvider({
      baseUrl: "http://x/v1",
      model: "m",
      responseFormat: "json_object",
      fetch: f.fn,
    }).complete(request);
    expect(f.body().response_format).toEqual({ type: "json_object" });
  });

  it("throws ProviderError with the status on HTTP errors", async () => {
    const f = fakeFetch(new Response("model not found", { status: 404 }));
    const error = await createOpenAICompatibleProvider({
      baseUrl: "http://x",
      model: "m",
      fetch: f.fn,
    })
      .complete(request)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ status: 404, message: "HTTP 404: model not found" });
  });

  it("throws ProviderError when the network fails", async () => {
    const f = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
    await expect(
      createOpenAICompatibleProvider({ baseUrl: "http://x", model: "m", fetch: f.fn }).complete(
        request,
      ),
    ).rejects.toThrow(/Request failed: fetch failed/);
  });

  it("times out", async () => {
    const hang: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    await expect(
      createOpenAICompatibleProvider({
        baseUrl: "http://x",
        model: "m",
        timeoutMs: 20,
        fetch: hang,
      }).complete(request),
    ).rejects.toThrow(/timed out after 20 ms/);
  });

  it.each([
    ["a body that is not JSON", new Response("<html>", { status: 200 })],
    ["no choices", new Response(JSON.stringify({ choices: [] }), { status: 200 })],
    ["non-string content", reply(null)],
  ])("throws ProviderError for %s", async (_label, response) => {
    const f = fakeFetch(response);
    await expect(
      createOpenAICompatibleProvider({ baseUrl: "http://x", model: "m", fetch: f.fn }).complete(
        request,
      ),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it("surfaces a model refusal", async () => {
    const f = fakeFetch(
      new Response(JSON.stringify({ choices: [{ message: { content: null, refusal: "no" } }] })),
    );
    await expect(
      createOpenAICompatibleProvider({ baseUrl: "http://x", model: "m", fetch: f.fn }).complete(
        request,
      ),
    ).rejects.toThrow(/Model refused: no/);
  });
});
