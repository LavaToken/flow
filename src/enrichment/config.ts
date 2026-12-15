import { configFromEnv, type ProviderConfig } from "../llm";
import { parseSettings, settingsToEnv } from "./settings";

/** What the `llm_env` Tauri command returns (src-tauri/src/llm_env.rs). */
export interface LlmEnv {
  env: Record<string, string>;
  dotenv: string | null;
  /** settings.json text, or null when the file doesn't exist. */
  settings: string | null;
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

/**
 * Provider config for the app. Later sources win:
 * settings.json < `.env.local` < environment variables, so the CLI's
 * developer overrides still apply. Throws when the config is incomplete
 * (e.g. no FLOW_LLM_MODEL) or settings.json is invalid.
 */
export function providerConfigFromLlmEnv({ env, dotenv, settings }: LlmEnv): ProviderConfig {
  const merged = {
    ...(settings === null ? {} : settingsToEnv(parseSettings(settings))),
    ...(dotenv ? parseDotenv(dotenv) : {}),
    ...env,
  };
  const config = configFromEnv(merged);
  if (config.provider !== "anthropic") return config;
  // In the webview the SDK can't read ANTHROPIC_API_KEY or an `ant auth` profile itself.
  const apiKey = config.apiKey ?? merged.ANTHROPIC_API_KEY;
  return { ...config, ...(apiKey ? { apiKey } : {}), dangerouslyAllowBrowser: true };
}
