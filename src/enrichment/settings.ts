import { z } from "zod";
import { PROVIDER_NAMES } from "../llm/config";

/**
 * `settings.json` in the app's config folder: the LLM provider (Apple's
 * on-device model when none is set and it's available), the capture hotkey,
 * the daily digest and whether deleting a note asks first. API keys are never stored here: they live in the OS keychain (see
 * src-tauri/src/keychain.rs), or come from FLOW_LLM_API_KEY / ANTHROPIC_API_KEY.
 * Launch at login lives in the OS too (see src-tauri/src/login.rs).
 */
export const PROVIDERS = PROVIDER_NAMES;
export type ProviderName = (typeof PROVIDERS)[number];

export const SettingsSchema = z
  .object({
    llm: z
      .object({
        provider: z.enum(PROVIDERS).optional(),
        base_url: z.url().optional(),
        model: z.string().min(1).optional(),
        response_format: z.enum(["json_schema", "json_object"]).optional(),
        timeout_ms: z.number().int().positive().optional(),
        effort: z.enum(["low", "medium", "high"]).optional(),
      })
      .strict()
      .optional(),
    capture: z
      .object({
        /** Global shortcut as a Tauri accelerator, e.g. "CmdOrCtrl+Shift+Space". */
        hotkey: z.string().trim().min(1).optional(),
      })
      .strict()
      .optional(),
    /** The daily digest notification (on at 08:00 when left out). */
    digest: z
      .object({
        enabled: z.boolean().optional(),
        /** Local time of day, 24-hour `HH:MM`. */
        time: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM")
          .optional(),
      })
      .strict()
      .optional(),
    notes: z
      .object({
        /** Ask before deleting an open note (on when left out). */
        confirm_delete: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;

/** Parses settings.json text. Throws a readable error for bad JSON or fields. */
export function parseSettings(text: string): Settings {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("settings.json is not valid JSON");
  }
  const parsed = SettingsSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  const problem = parsed.error.issues
    .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
    .join("; ");
  throw new Error(`settings.json: ${problem}`);
}

/** The FLOW_LLM_* variables these settings stand for, so one parser (configFromEnv) handles both. */
export function settingsToEnv(settings: Settings): Record<string, string> {
  const llm = settings.llm ?? {};
  const entries: [string, string | number | undefined][] = [
    ["FLOW_LLM_PROVIDER", llm.provider],
    ["FLOW_LLM_BASE_URL", llm.base_url],
    ["FLOW_LLM_MODEL", llm.model],
    ["FLOW_LLM_RESPONSE_FORMAT", llm.response_format],
    ["FLOW_LLM_TIMEOUT_MS", llm.timeout_ms],
    ["FLOW_LLM_EFFORT", llm.effort],
  ];
  return Object.fromEntries(
    entries.flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])),
  );
}

/** Pretty-printed file contents for `settings`. */
export function serializeSettings(settings: Settings): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}
