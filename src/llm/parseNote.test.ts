// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { DOMAINS } from "../domain/note";
import { createParseNote } from "./parseNote";
import { notePrompt } from "./prompt";
import { ProviderError, type CompletionRequest, type LlmProvider } from "./provider";
import { LLM_OUTPUT_JSON_SCHEMA, LlmOutputSchema, TITLE_MAX_LENGTH } from "./schema";

const NOW = new Date("2026-12-10T20:00:00Z"); // Thu, 12:00 PST
const TZ = "America/Los_Angeles";
const NOTE = "email Prof Okafor about extension, due fri";

/** A provider that returns the given replies in order (or throws them if they're Errors). */
function scripted(...replies: (string | Error)[]) {
  const calls: CompletionRequest[] = [];
  const provider: LlmProvider = {
    complete: vi.fn((request: CompletionRequest) => {
      calls.push(structuredClone({ messages: request.messages, schema: request.schema }));
      const next = replies.shift();
      if (next === undefined) throw new Error("unexpected extra call");
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }),
  };
  return { provider, calls };
}

const good = JSON.stringify({ title: "Email Prof Okafor about extension", domain: "school" });

describe("parseNote", () => {
  it("combines the LLM's title/domain with chrono's date", async () => {
    const { provider, calls } = scripted(good);
    const result = await createParseNote(provider)(NOTE, NOW, TZ);

    expect(result).toEqual({
      ok: true,
      note: {
        title: "Email Prof Okafor about extension",
        domain: "school",
        due: "2026-12-11T17:00:00.000Z",
        due_confidence: "fuzzy",
        recurrence: null,
        remind_before: null,
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.schema).toEqual(LLM_OUTPUT_JSON_SCHEMA);
    expect(calls[0]?.messages.at(-1)).toEqual({ role: "user", content: notePrompt(NOTE) });
  });

  it("finds a repeat rule in the text and takes its phrase out of the title", async () => {
    const { provider } = scripted(
      JSON.stringify({ title: "Take out trash every Monday", domain: "personal" }),
    );
    const result = await createParseNote(provider)("take out trash every monday", NOW, TZ);
    expect(result).toMatchObject({
      ok: true,
      note: {
        title: "Take out trash",
        recurrence: "weekly",
        due: "2026-12-14T17:00:00.000Z",
        due_confidence: "fuzzy",
      },
    });
  });

  it("leaves the reminder phrase out of the prompt and the title", async () => {
    const { provider, calls } = scripted(
      JSON.stringify({ title: "Turn in homework", domain: "school" }),
    );
    const text = "turn in homework tomorrow 9am, remind me at 7am";
    const result = await createParseNote(provider)(text, NOW, TZ);
    expect(calls[0]?.messages.at(-1)?.content).toBe(notePrompt("turn in homework tomorrow 9am"));
    expect(result).toMatchObject({
      ok: true,
      note: { title: "Turn in homework", due: "2026-12-11T17:00:00.000Z", remind_before: 120 },
    });
  });

  it("ignores any date the model tries to add", async () => {
    const { provider } = scripted(
      JSON.stringify({ title: "Call mom", domain: "personal", due: "1999-01-01" }),
      JSON.stringify({ title: "Call mom", domain: "personal" }),
    );
    const result = await createParseNote(provider)("call mom", NOW, TZ);
    expect(result).toMatchObject({ ok: true, note: { due: null, due_confidence: "none" } });
  });

  it("takes the note's date back out of a title that kept it", async () => {
    const reply = JSON.stringify({
      title: "Call Jordan Reyes tomorrow at 3:30",
      domain: "career",
    });
    const { provider } = scripted(reply);
    const result = await createParseNote(provider)("call jordan reyes tomorrow 3:30", NOW, TZ);
    expect(result.ok && result.note.title).toBe("Call Jordan Reyes");
  });

  it("accepts JSON wrapped in a code fence", async () => {
    const { provider } = scripted("```json\n" + good + "\n```");
    expect((await createParseNote(provider)(NOTE, NOW, TZ)).ok).toBe(true);
  });

  it("shortens an over-long title instead of failing", async () => {
    const { provider } = scripted(JSON.stringify({ title: "a".repeat(200), domain: "other" }));
    const result = await createParseNote(provider)("x", NOW, TZ);
    expect(result.ok && result.note.title.length).toBe(TITLE_MAX_LENGTH);
  });

  it("retries once with the validation problem, then succeeds", async () => {
    const { provider, calls } = scripted(
      '{"title": "Email Prof Okafor", "domain": "homework"}',
      good,
    );
    const result = await createParseNote(provider)(NOTE, NOW, TZ);

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    const retry = calls[1]?.messages ?? [];
    expect(retry.at(-2)).toEqual({
      role: "assistant",
      content: '{"title": "Email Prof Okafor", "domain": "homework"}',
    });
    expect(retry.at(-1)?.content).toMatch(/domain/);
  });

  it("retries once after non-JSON output", async () => {
    const { provider, calls } = scripted("Sure! Here's the JSON you asked for.", good);
    expect((await createParseNote(provider)(NOTE, NOW, TZ)).ok).toBe(true);
    expect(calls[1]?.messages.at(-1)?.content).toMatch(/not valid JSON/);
  });

  it("returns invalid_output after two bad replies, without throwing", async () => {
    const { provider, calls } = scripted("nope", '{"title": ""}');
    const result = await createParseNote(provider)(NOTE, NOW, TZ);

    expect(result).toMatchObject({ ok: false, reason: "invalid_output", attempts: 2 });
    expect(calls).toHaveLength(2);
  });

  it("returns provider_error without retrying when the endpoint fails", async () => {
    const { provider, calls } = scripted(
      new ProviderError("HTTP 503: overloaded", { status: 503 }),
    );
    const result = await createParseNote(provider)(NOTE, NOW, TZ);

    expect(result).toEqual({
      ok: false,
      reason: "provider_error",
      message: "HTTP 503: overloaded",
      attempts: 1,
    });
    expect(calls).toHaveLength(1);
  });

  it("returns provider_error when the retry's request fails", async () => {
    const { provider } = scripted("garbage", new Error("socket hang up"));
    expect(await createParseNote(provider)(NOTE, NOW, TZ)).toMatchObject({
      ok: false,
      reason: "provider_error",
      attempts: 2,
    });
  });

  it("returns invalid_input for a bad time zone and never calls the model", async () => {
    const { provider, calls } = scripted(good);
    const result = await createParseNote(provider)(NOTE, NOW, "Not/AZone");
    expect(result).toMatchObject({ ok: false, reason: "invalid_input", attempts: 0 });
    expect(calls).toHaveLength(0);
  });

  it("never throws, even if the provider throws synchronously", async () => {
    const provider: LlmProvider = {
      complete: () => {
        throw new TypeError("boom");
      },
    };
    await expect(createParseNote(provider)(NOTE, NOW, TZ)).resolves.toMatchObject({ ok: false });
  });
});

describe("LLM output schema", () => {
  it("applies the model's meridiem hint to a time written without am/pm", async () => {
    const reply = (meridiem?: string) =>
      JSON.stringify({ title: "Call Jordan", domain: "career", ...(meridiem ? { meridiem } : {}) });
    const parse = (r: string) =>
      createParseNote(scripted(r).provider)("call jordan at 3:30", NOW, TZ);

    expect(await parse(reply("pm"))).toMatchObject({
      ok: true,
      note: { due: "2026-12-10T23:30:00.000Z", due_confidence: "exact" },
    });
    // No hint (or "none", or a model that leaves it out): chrono's own reading.
    expect(await parse(reply("none"))).toEqual(await parse(reply()));
  });

  it("ignores the hint when the note says am or pm", async () => {
    const reply = JSON.stringify({ title: "Call Jordan", domain: "career", meridiem: "pm" });
    const result = await createParseNote(scripted(reply).provider)(
      "call jordan at 9:30am",
      NOW,
      TZ,
    );
    expect(result).toMatchObject({ note: { due: "2026-12-11T17:30:00.000Z" } });
  });

  it("JSON schema sent to the model matches the zod schema", () => {
    const { schema } = LLM_OUTPUT_JSON_SCHEMA;
    expect(Object.keys(schema.properties).sort()).toEqual(
      Object.keys(LlmOutputSchema.shape).sort(),
    );
    expect(schema.required).toEqual(Object.keys(LlmOutputSchema.shape));
    expect(schema.properties.domain.enum).toEqual([...DOMAINS]);
    expect(schema.additionalProperties).toBe(false);
  });
});
