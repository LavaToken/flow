// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createAnthropicProvider } from "./anthropic";
import { ProviderError, type CompletionRequest } from "./provider";
import { LLM_OUTPUT_JSON_SCHEMA } from "./schema";

const request: CompletionRequest = {
  messages: [
    { role: "system", content: "SYSTEM PROMPT" },
    { role: "user", content: "email Prof Okafor" },
  ],
  schema: LLM_OUTPUT_JSON_SCHEMA,
};

function message(overrides: Record<string, unknown> = {}) {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text: '{"title":"Email Prof Okafor","domain":"school"}' }],
    stop_reason: "end_turn",
    stop_details: null,
    usage: { input_tokens: 10, output_tokens: 5 },
    ...overrides,
  };
}

/** A fake fetch that the real SDK client sends its HTTP requests to. */
function fakeFetch(...responses: Response[]) {
  const fn = vi.fn<typeof fetch>(() => {
    const next = responses.shift();
    return next ? Promise.resolve(next) : Promise.reject(new TypeError("fetch failed"));
  });
  const call = (i = 0) => {
    const [url, init] = fn.mock.calls[i] ?? [];
    const headers = new Headers(init?.headers);
    return {
      url: url instanceof Request ? url.url : (url?.toString() ?? ""),
      headers,
      body: JSON.parse(init?.body as string) as Record<string, unknown>,
    };
  };
  return { fn, call };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function provider(fetch: typeof globalThis.fetch, extra = {}) {
  return createAnthropicProvider({
    apiKey: "sk-ant-test",
    baseURL: "https://api.anthropic.com",
    fetch,
    maxRetries: 0,
    ...extra,
  });
}

describe("Anthropic provider", () => {
  it("sends a structured-output Messages request and returns the JSON text", async () => {
    const f = fakeFetch(json(message()));
    await expect(provider(f.fn).complete(request)).resolves.toBe(
      '{"title":"Email Prof Okafor","domain":"school"}',
    );

    const { url, headers, body } = f.call();
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    // SDK 1.x sends the key as a bearer token.
    expect(headers.get("authorization")).toBe("Bearer sk-ant-test");
    expect(headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(body).toMatchObject({
      model: "claude-opus-5-5",
      system: "SYSTEM PROMPT",
      messages: [{ role: "user", content: "email Prof Okafor" }],
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: LLM_OUTPUT_JSON_SCHEMA.schema },
      },
      fallbacks: "default",
    });
    expect(body).not.toHaveProperty("thinking");
    expect(body).not.toHaveProperty("temperature");
  });

  it("passes the retry conversation through as user/assistant turns", async () => {
    const f = fakeFetch(json(message()));
    await provider(f.fn).complete({
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: "oops" },
        { role: "user", content: "try again" },
      ],
    });
    expect(f.call().body.messages).toEqual([
      { role: "user", content: "email Prof Okafor" },
      { role: "assistant", content: "oops" },
      { role: "user", content: "try again" },
    ]);
  });

  it("uses the configured model and effort", async () => {
    const f = fakeFetch(json(message()));
    await provider(f.fn, { model: "claude-haiku-5-5", effort: "medium" }).complete(request);
    expect(f.call().body).toMatchObject({
      model: "claude-haiku-5-5",
      output_config: { effort: "medium" },
    });
  });

  it("joins text blocks and ignores thinking blocks", async () => {
    const f = fakeFetch(
      json(
        message({
          content: [
            { type: "thinking", thinking: "", signature: "sig" },
            { type: "text", text: '{"title":"A",' },
            { type: "text", text: '"domain":"other"}' },
          ],
        }),
      ),
    );
    await expect(provider(f.fn).complete(request)).resolves.toBe('{"title":"A","domain":"other"}');
  });

  it("turns a refusal into a ProviderError", async () => {
    const f = fakeFetch(
      json(
        message({
          content: [],
          stop_reason: "refusal",
          stop_details: { type: "refusal", category: "cyber", explanation: "not allowed" },
        }),
      ),
    );
    await expect(provider(f.fn).complete(request)).rejects.toThrow(/declined.*not allowed/);
  });

  it("reports a reply cut off by max_tokens", async () => {
    const f = fakeFetch(json(message({ stop_reason: "max_tokens" })));
    await expect(provider(f.fn).complete(request)).rejects.toThrow(/max_tokens/);
  });

  it("maps HTTP errors to ProviderError with the status", async () => {
    const f = fakeFetch(
      json({ type: "error", error: { type: "authentication_error", message: "bad key" } }, 401),
    );
    const error = await provider(f.fn)
      .complete(request)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ status: 401 });
    expect((error as Error).message).toMatch(/ant auth login/);
  });

  it("maps overload errors", async () => {
    const f = fakeFetch(
      json({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529),
    );
    await expect(provider(f.fn).complete(request)).rejects.toMatchObject({ status: 529 });
  });

  it("maps network failures", async () => {
    const f = fakeFetch();
    await expect(provider(f.fn).complete(request)).rejects.toThrow(/Could not reach Claude/);
  });
});
