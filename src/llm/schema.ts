import { z } from "zod";
import { DOMAINS } from "../domain/note";

export const TITLE_MAX_LENGTH = 80;

export const MERIDIEMS = ["am", "pm", "none"] as const;

/**
 * What the LLM returns. It never returns dates: those come from chrono-node.
 * Over-long titles are shortened rather than rejected.
 */
export const LlmOutputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .transform((t) => (t.length > TITLE_MAX_LENGTH ? `${t.slice(0, TITLE_MAX_LENGTH - 1)}…` : t)),
    domain: z.enum(DOMAINS),
    /**
     * For a clock time written without am/pm, the half of the day that fits
     * ("call at 3:30" → pm). Missing counts as "none", so small models that
     * leave it out still pass. Only a hint: chrono does the date math.
     */
    meridiem: z.enum(MERIDIEMS).default("none"),
  })
  .strict();

export type LlmOutput = z.infer<typeof LlmOutputSchema>;

/**
 * JSON Schema sent to the provider. Written by hand so it stays within the
 * subset OpenAI's strict mode accepts (no minLength/maxLength); a test checks
 * it matches `LlmOutputSchema`.
 */
export const LLM_OUTPUT_JSON_SCHEMA = {
  name: "parsed_note",
  schema: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "Short task starting with a verb; keeps names; no dates, days or times",
      },
      domain: { type: "string", enum: [...DOMAINS] },
      meridiem: {
        type: "string",
        enum: [...MERIDIEMS],
        description: "am or pm for a clock time written without one, else none",
      },
    },
    required: ["title", "domain", "meridiem"],
    additionalProperties: false,
  },
} as const;
