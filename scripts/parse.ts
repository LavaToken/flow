/**
 * Try parse_note against a real endpoint:
 *
 *   npm run parse -- "email Prof Lee about extension, due fri"
 *   npm run parse -- "call mom tomorrow 3pm" --tz America/New_York --now 2026-12-10T12:00:00Z
 *
 * Settings come from FLOW_LLM_* environment variables or a `.env.local` file
 * (see src/llm/config.ts). Exits 1 when parsing fails.
 */
import { parseArgs } from "node:util";
import { existsSync } from "node:fs";
import {
  configFromEnv,
  createOpenAICompatibleProvider,
  createParseNote,
  extractDue,
} from "../src/llm";

const usage = 'Usage: npm run parse -- "note text" [--tz Area/City] [--now ISO-8601]';

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tz: { type: "string" },
    now: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

const text = positionals.join(" ").trim();
if (values.help || !text) {
  console.error(usage);
  process.exit(values.help ? 0 : 2);
}

const now = values.now ? new Date(values.now) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`Invalid --now: ${values.now ?? ""}`);
  process.exit(2);
}
const tz = values.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

let config;
try {
  config = configFromEnv(process.env);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}

console.error(`model ${config.model} @ ${config.baseUrl} | now ${now.toISOString()} | tz ${tz}`);
const started = performance.now();
const result = await createParseNote(createOpenAICompatibleProvider(config))(text, now, tz);
const ms = Math.round(performance.now() - started);

let matched: string | null = null;
try {
  matched = extractDue(text, now, tz).matched_text;
} catch {
  // invalid tz is already reported in `result`
}

console.log(JSON.stringify({ ...result, date_match: matched, ms }, null, 2));
process.exit(result.ok ? 0 : 1);
