/**
 * Score parse_note against a set of labelled notes:
 *
 *   npm run eval
 *   npm run eval -- --file evals/notes.jsonl --concurrency 4
 *
 * Uses the provider in FLOW_LLM_* environment variables or `.env.local`
 * (see src/llm/config.ts), so contributors can compare models by changing
 * those. Prints results only; nothing is written to disk. Exits 1 when
 * any note fails.
 */
import { parseArgs } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import {
  configFromEnv,
  createParseNote,
  createProvider,
  describeProvider,
  formatReport,
  parseEvalCases,
  runEval,
  summarize,
} from "../src/llm";

const usage = "Usage: npm run eval -- [--file evals/notes.jsonl] [--concurrency N]";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { values } = parseArgs({
  options: {
    file: { type: "string", default: "evals/notes.jsonl" },
    concurrency: { type: "string", default: "1" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help) {
  console.log(usage);
  process.exit(0);
}

const concurrency = Number(values.concurrency);
if (!Number.isInteger(concurrency) || concurrency < 1) {
  console.error(`--concurrency must be a positive integer, got ${values.concurrency}`);
  process.exit(2);
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

let cases;
try {
  cases = parseEvalCases(readFileSync(values.file, "utf8"));
} catch (err) {
  console.error(`${values.file}: ${message(err)}`);
  process.exit(2);
}

let config;
try {
  config = configFromEnv(process.env);
} catch (err) {
  console.error(message(err));
  process.exit(2);
}
if (cases.length === 0) {
  console.error(`${values.file}: no notes`);
  process.exit(2);
}

const header = `${describeProvider(config)} | ${values.file} | concurrency ${concurrency}`;
console.error(header);

const scores = await runEval(createParseNote(createProvider(config)), cases, {
  concurrency,
  onCase: (s, i) => {
    const mark = s.domain_ok && s.due_ok && s.title_ok ? "ok  " : "FAIL";
    console.error(`  [${i + 1}/${cases.length}] ${mark} ${s.ms}ms  ${s.case.text}`);
  },
});

const summary = summarize(scores);
console.log(`\n${formatReport(summary, header)}`);
process.exit(summary.failures.length === 0 ? 0 : 1);
