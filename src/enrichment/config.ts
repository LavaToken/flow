import { configFromEnv, type ProviderConfig } from "../llm";
import { parseSettings, settingsToEnv } from "./settings";

/** What the `llm_env` Tauri command returns (src-tauri/src/llm_env.rs). */
export interface LlmEnv {
  env: Record<string, string>;
  dotenv: string | null;
  /** settings.json text, or null when the file doesn't exist. */
  settings: string | null;
  /** API keys saved in the OS keychain, by provider name. */
  api_keys: Record<string, string>;
}

/**
 * Minimal `.env` parser: `KEY=value` lines, `#` comments, optional `export `,
 * and single or double quotes around the value. Other lines are ignored.
 */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(rawLine);
    if (!match) continue;
    const [, key = "", rest = ""] = match;
    let value = rest.trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    out[key] = value;
  }
  return out;
}

/** Where a setting's value came from, lowest precedence first. */
export type SettingSource = "settings" | "keychain" | "dotenv" | "env";

/** The settings the settings screen edits, and the variables that can override them. */
export const OVERRIDABLE = {
  provider: ["FLOW_LLM_PROVIDER"],
  base_url: ["FLOW_LLM_BASE_URL"],
  model: ["FLOW_LLM_MODEL"],
  api_key: ["FLOW_LLM_API_KEY", "ANTHROPIC_API_KEY"],
} as const;

export type OverridableField = keyof typeof OVERRIDABLE;

export interface Override {
  source: "dotenv" | "env";
  variable: string;
}

/**
 * Which edited settings are overridden by `.env.local` or environment
 * variables (env wins). ANTHROPIC_API_KEY only counts for the anthropic provider.
 */
export function findOverrides(
  { env, dotenv }: Pick<LlmEnv, "env" | "dotenv">,
  provider: string,
): Partial<Record<OverridableField, Override>> {
  const dot = dotenv ? parseDotenv(dotenv) : {};
  const out: Partial<Record<OverridableField, Override>> = {};
  for (const [field, variables] of Object.entries(OVERRIDABLE) as [
    OverridableField,
    readonly string[],
  ][]) {
    for (const variable of variables) {
      if (variable === "ANTHROPIC_API_KEY" && provider !== "anthropic") continue;
      if (env[variable]?.trim()) out[field] ??= { source: "env", variable };
    }
    for (const variable of variables) {
      if (variable === "ANTHROPIC_API_KEY" && provider !== "anthropic") continue;
      if (dot[variable]?.trim()) out[field] ??= { source: "dotenv", variable };
    }
  }
  return out;
}

/** The FLOW_LLM_* variables from every source, later sources winning. Keys aside. */
export function mergedEnv({ env, dotenv, settings }: LlmEnv): Record<string, string> {
  return {
    ...(settings === null ? {} : settingsToEnv(parseSettings(settings))),
    ...(dotenv ? parseDotenv(dotenv) : {}),
    ...env,
  };
}

/**
 * Provider config for the app. Later sources win:
 * settings.json and the keychain < `.env.local` < environment variables, so the
 * CLI's developer overrides still apply. Throws when the config is incomplete
 * (e.g. no FLOW_LLM_MODEL) or settings.json is invalid.
 */
export function providerConfigFromLlmEnv(llmEnv: LlmEnv): ProviderConfig {
  const merged = mergedEnv(llmEnv);
  const config = configFromEnv(merged);
  if (config.provider === "apple") return config;
  // In the webview the Anthropic SDK can't read ANTHROPIC_API_KEY or an `ant auth` profile itself.
  const apiKey =
    config.apiKey ??
    (config.provider === "anthropic" ? merged.ANTHROPIC_API_KEY?.trim() || undefined : undefined) ??
    llmEnv.api_keys[config.provider];
  if (config.provider !== "anthropic") return apiKey ? { ...config, apiKey } : config;
  return { ...config, ...(apiKey ? { apiKey } : {}), dangerouslyAllowBrowser: true };
}
