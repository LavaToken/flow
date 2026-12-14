import { z } from "zod";
import { DOMAINS } from "../domain/note";
import type { ParseNote, ParseResult } from "../domain/parser";

/**
 * Scoring for `npm run eval` (scripts/eval.ts). Pure functions plus a runner
 * that takes `parse_note` and a clock, so everything here is testable offline.
 */

/** A title passes when its token-overlap F1 with the expected title is at least this. */
export const TITLE_PASS_F1 = 0.5;

const isoInstant = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "not an ISO date");

/** One line of evals/notes.jsonl. */
export const EvalCaseSchema = z
  .object({
    text: z.string().min(1),
    domain: z.enum(DOMAINS),
    due: isoInstant.nullable(),
    title: z.string().min(1),
    now: isoInstant,
    tz: z.string().min(1),
  })
  .strict();

export type EvalCase = z.infer<typeof EvalCaseSchema>;

/** Parses JSONL. Throws with the line number on the first bad row. */
export function parseEvalCases(jsonl: string): EvalCase[] {
  const cases: EvalCase[] = [];
  jsonl.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new Error(`line ${i + 1}: not valid JSON`);
    }
    const parsed = EvalCaseSchema.safeParse(json);
    if (!parsed.success) {
      const problem = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      throw new Error(`line ${i + 1}: ${problem}`);
    }
    cases.push(parsed.data);
  });
  return cases;
}

/** Lowercased alphanumeric tokens. */
export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Token-overlap F1 (multiset), 0..1. Two empty titles score 1. */
export function titleF1(expected: string, actual: string): number {
  const exp = tokenize(expected);
  const act = tokenize(actual);
  if (exp.length === 0 && act.length === 0) return 1;
  if (exp.length === 0 || act.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const t of exp) counts.set(t, (counts.get(t) ?? 0) + 1);
  let overlap = 0;
  for (const t of act) {
    const left = counts.get(t) ?? 0;
    if (left > 0) {
      overlap++;
      counts.set(t, left - 1);
    }
  }
  return (2 * overlap) / (exp.length + act.length);
}

/** Same instant, or both null. "...Z" and "+00:00" forms of one instant match. */
export function sameDue(expected: string | null, actual: string | null): boolean {
  if (expected === null || actual === null) return expected === actual;
  return Date.parse(expected) === Date.parse(actual);
}

export interface CaseScore {
  case: EvalCase;
  result: ParseResult;
  ms: number;
  domain_ok: boolean;
  due_ok: boolean;
  title_f1: number;
  title_ok: boolean;
}

export function scoreCase(c: EvalCase, result: ParseResult, ms: number): CaseScore {
  if (!result.ok) {
    return { case: c, result, ms, domain_ok: false, due_ok: false, title_f1: 0, title_ok: false };
  }
  const f1 = titleF1(c.title, result.note.title);
  return {
    case: c,
    result,
    ms,
    domain_ok: result.note.domain === c.domain,
    due_ok: sameDue(c.due, result.note.due),
    title_f1: f1,
    title_ok: f1 >= TITLE_PASS_F1,
  };
}

export interface EvalSummary {
  total: number;
  parse_failures: number;
  domain_accuracy: number;
  due_accuracy: number;
  title_pass_rate: number;
  title_mean_f1: number;
  latency_ms: { mean: number; p50: number; p95: number; max: number };
  failures: CaseScore[];
}

/** Nearest-rank percentile of an ascending array. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] ?? 0;
}

export function summarize(scores: CaseScore[]): EvalSummary {
  const n = scores.length;
  const rate = (k: number) => (n === 0 ? 0 : k / n);
  const count = (pred: (s: CaseScore) => boolean) => scores.filter(pred).length;
  const ms = scores.map((s) => s.ms).sort((a, b) => a - b);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  return {
    total: n,
    parse_failures: count((s) => !s.result.ok),
    domain_accuracy: rate(count((s) => s.domain_ok)),
    due_accuracy: rate(count((s) => s.due_ok)),
    title_pass_rate: rate(count((s) => s.title_ok)),
    title_mean_f1: rate(sum(scores.map((s) => s.title_f1))),
    latency_ms: {
      mean: n === 0 ? 0 : Math.round(sum(ms) / n),
      p50: percentile(ms, 50),
      p95: percentile(ms, 95),
      max: ms[ms.length - 1] ?? 0,
    },
    failures: scores.filter((s) => !(s.domain_ok && s.due_ok && s.title_ok)),
  };
}

export interface RunEvalOptions {
  /** Notes in flight at once. 1 keeps latency numbers comparable. */
  concurrency?: number;
  /** Milliseconds clock; defaults to `performance.now`. */
  clock?: () => number;
  onCase?: (score: CaseScore, index: number) => void;
}

/** Runs every case through `parseNote`; results come back in input order. */
export async function runEval(
  parseNote: ParseNote,
  cases: EvalCase[],
  options: RunEvalOptions = {},
): Promise<CaseScore[]> {
  const clock = options.clock ?? (() => performance.now());
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 1));
  const scores = new Array<CaseScore>(cases.length);
  let next = 0;

  async function worker() {
    while (next < cases.length) {
      const index = next++;
      const c = cases[index];
      if (c === undefined) return;
      const started = clock();
      const result = await parseNote(c.text, new Date(c.now), c.tz);
      const score = scoreCase(c, result, Math.round(clock() - started));
      scores[index] = score;
      options.onCase?.(score, index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, cases.length) }, worker));
  return scores;
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

/** Plain-text report for the terminal. */
export function formatReport(summary: EvalSummary, header: string): string {
  const { total: n, latency_ms: l } = summary;
  const of = (rate: number) => `${pct(rate)}  (${Math.round(rate * n)}/${n})`;
  const lines = [
    header,
    "",
    `notes          ${n}`,
    `parse failures ${summary.parse_failures}`,
    `domain         ${of(summary.domain_accuracy)}`,
    `due            ${of(summary.due_accuracy)}`,
    `title          ${of(summary.title_pass_rate)}  mean F1 ${summary.title_mean_f1.toFixed(2)}  (pass ≥ ${TITLE_PASS_F1})`,
    `latency ms     p50 ${l.p50}  p95 ${l.p95}  mean ${l.mean}  max ${l.max}`,
  ];

  lines.push("", `failures (${summary.failures.length})`);
  if (summary.failures.length === 0) lines.push("  none");
  for (const f of summary.failures) {
    lines.push("", `  "${f.case.text}"  [${f.case.tz}, now ${f.case.now}]`);
    if (!f.result.ok) {
      lines.push(`    parse failed (${f.result.reason}): ${f.result.message}`);
      continue;
    }
    const got = f.result.note;
    if (!f.domain_ok) lines.push(`    domain  expected ${f.case.domain}, got ${got.domain}`);
    if (!f.due_ok)
      lines.push(`    due     expected ${f.case.due ?? "null"}, got ${got.due ?? "null"}`);
    if (!f.title_ok) {
      lines.push(
        `    title   expected "${f.case.title}", got "${got.title}" (F1 ${f.title_f1.toFixed(2)})`,
      );
    }
  }
  return lines.join("\n");
}
