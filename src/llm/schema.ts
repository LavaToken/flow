import { z } from "zod";
import { DOMAINS } from "../domain/note";

export const TITLE_MAX_LENGTH = 80;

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
      title: { type: "string", description: "Short imperative title, no dates or times" },
      domain: { type: "string", enum: [...DOMAINS] },
    },
    required: ["title", "domain"],
    additionalProperties: false,
  },
} as const;
