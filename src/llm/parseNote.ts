import type { ParseNote, ParseResult } from "../domain/parser";
import { stripRecurrenceFromTitle } from "../domain/recurrence";
import { assertValidTimeZone, readWhen, type WhenReading } from "./dates";
import { buildMessages, buildRetryMessages } from "./prompt";
import type { LlmProvider } from "./provider";
import { LLM_OUTPUT_JSON_SCHEMA, LlmOutputSchema, type LlmOutput } from "./schema";
import { stripDateFromTitle } from "./title";

/** One initial attempt plus one retry on invalid output. */
export const MAX_ATTEMPTS = 2;

type Validation = { ok: true; value: LlmOutput } | { ok: false; problem: string };

function validate(reply: string): Validation {
  let json: unknown;
  try {
    json = JSON.parse(stripCodeFence(reply));
  } catch {
    return { ok: false, problem: "not valid JSON" };
  }
  const parsed = LlmOutputSchema.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data };
  const problem = parsed.error.issues
    .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
    .join("; ");
  return { ok: false, problem };
}

/** Some local models wrap JSON in ```json fences even in JSON mode. */
function stripCodeFence(reply: string): string {
  const match = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(reply);
  return match?.[1] ?? reply;
}

/**
 * Builds `parse_note(text, now, tz)`. Dates, repeats and reminder times come from the text itself
 * (`readWhen`); the LLM only supplies title and domain. Never throws.
 */
export function createParseNote(provider: LlmProvider): ParseNote {
  return async (text, now, tz): Promise<ParseResult> => {
    let reading: WhenReading;
    try {
      assertValidTimeZone(tz);
      reading = readWhen(text, now, tz);
    } catch (err) {
      return {
        ok: false,
        reason: "invalid_input",
        message: err instanceof Error ? err.message : String(err),
        attempts: 0,
      };
    }

    // "Remind me 30 minutes before" is about the reminder, not the task.
    let messages = buildMessages(reading.task_text);
    let lastProblem = "";
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let reply: string;
      try {
        reply = await provider.complete({ messages, schema: LLM_OUTPUT_JSON_SCHEMA });
      } catch (err) {
        return {
          ok: false,
          reason: "provider_error",
          message: err instanceof Error ? err.message : String(err),
          attempts: attempt,
        };
      }

      const result = validate(reply);
      if (result.ok) {
        const { meridiem } = result.value;
        const when = meridiem === "none" ? reading : readWhen(text, now, tz, meridiem);
        const repeat = when.recurrence !== null;
        const title = repeat ? stripRecurrenceFromTitle(result.value.title) : result.value.title;
        return {
          ok: true,
          note: {
            title: stripDateFromTitle(title, when.matched_text, when.keep),
            domain: result.value.domain,
            due: when.due,
            due_confidence: when.due_confidence,
            recurrence: when.recurrence,
            remind_before: when.remind_before,
          },
        };
      }
      lastProblem = result.problem;
      messages = buildRetryMessages(messages, reply, result.problem);
    }

    return {
      ok: false,
      reason: "invalid_output",
      message: `Model output was invalid after ${MAX_ATTEMPTS} attempts: ${lastProblem}`,
      attempts: MAX_ATTEMPTS,
    };
  };
}
