// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ParseNote, ParseResult } from "../domain/parser";
import {
  formatReport,
  parseEvalCases,
  runEval,
  sameDue,
  scoreCase,
  summarize,
  titleF1,
  tokenize,
  type EvalCase,
} from "./eval";

const CASE: EvalCase = {
  text: "call mom tomorrow 3pm",
  domain: "personal",
  due: "2026-12-11T20:00:00.000Z",
  title: "Call mom",
  now: "2026-12-10T18:00:00Z",
  tz: "America/New_York",
};

const ok = (title: string, domain: EvalCase["domain"], due: string | null): ParseResult => ({
  ok: true,
  note: {
    title,
    domain,
    due,
    due_confidence: due ? "exact" : "none",
    recurrence: null,
    remind_before: null,
  },
});

describe("parseEvalCases", () => {
  it("parses rows and skips blank lines", () => {
    const cases = parseEvalCases(
      `${JSON.stringify(CASE)}\n\n${JSON.stringify({ ...CASE, due: null })}\n`,
    );
    expect(cases).toHaveLength(2);
    expect(cases[1]?.due).toBeNull();
  });

  it("reports the line of a bad row", () => {
    expect(() => parseEvalCases(`${JSON.stringify(CASE)}\n{`)).toThrow("line 2: not valid JSON");
    expect(() => parseEvalCases(JSON.stringify({ ...CASE, domain: "work" }))).toThrow(
      /line 1: domain/,
    );
    expect(() => parseEvalCases(JSON.stringify({ ...CASE, now: undefined }))).toThrow(
      /line 1: now/,
    );
    expect(() => parseEvalCases(JSON.stringify({ ...CASE, due: "soon" }))).toThrow(/line 1: due/);
  });

  it("accepts the shipped evals/notes.jsonl", () => {
    const cases = parseEvalCases(readFileSync("evals/notes.jsonl", "utf8"));
    expect(cases.length).toBeGreaterThanOrEqual(15);
  });
});

describe("titleF1", () => {
  it("ignores case and punctuation", () => {
    expect(tokenize("Email Prof. Okafor, re: extension")).toEqual([
      "email",
      "prof",
      "okafor",
      "re",
      "extension",
    ]);
    expect(titleF1("Call mom", "call MOM!")).toBe(1);
  });

  it("scores partial overlap", () => {
    // overlap 2, lengths 2 and 4 → 2*2/6
    expect(titleF1("Call mom", "Call mom about dinner")).toBeCloseTo(2 / 3);
    expect(titleF1("Pay rent", "Buy groceries")).toBe(0);
  });

  it("counts repeated tokens once each", () => {
    expect(titleF1("go", "go go")).toBeCloseTo(2 / 3);
  });

  it("handles empty titles", () => {
    expect(titleF1("", "")).toBe(1);
    expect(titleF1("x", "")).toBe(0);
  });
});

describe("sameDue", () => {
  it("compares instants, not strings", () => {
    expect(sameDue("2026-12-11T20:00:00.000Z", "2026-12-11T15:00:00-05:00")).toBe(true);
    expect(sameDue("2026-12-11T20:00:00.000Z", "2026-12-11T20:01:00.000Z")).toBe(false);
  });

  it("treats null as a value", () => {
    expect(sameDue(null, null)).toBe(true);
    expect(sameDue(null, "2026-12-11T20:00:00.000Z")).toBe(false);
    expect(sameDue("2026-12-11T20:00:00.000Z", null)).toBe(false);
  });
});

describe("scoreCase", () => {
  it("scores each field", () => {
    const s = scoreCase(CASE, ok("Call mom about dinner", "career", CASE.due), 120);
    expect(s).toMatchObject({ domain_ok: false, due_ok: true, title_ok: true, ms: 120 });
    expect(s.title_f1).toBeCloseTo(2 / 3);
  });

  it("fails every field when parsing failed", () => {
    const failed: ParseResult = {
      ok: false,
      reason: "provider_error",
      message: "down",
      attempts: 1,
    };
    expect(scoreCase(CASE, failed, 5)).toMatchObject({
      domain_ok: false,
      due_ok: false,
      title_ok: false,
      title_f1: 0,
    });
  });
});

describe("summarize", () => {
  it("computes rates, latency and failures", () => {
    const scores = [
      scoreCase(CASE, ok("Call mom", "personal", CASE.due), 100),
      scoreCase(CASE, ok("Call mom", "school", CASE.due), 300),
      scoreCase(CASE, ok("Something else", "personal", null), 200),
      scoreCase(CASE, { ok: false, reason: "invalid_output", message: "bad", attempts: 2 }, 400),
    ];
    const summary = summarize(scores);
    expect(summary).toMatchObject({
      total: 4,
      parse_failures: 1,
      domain_accuracy: 0.5,
      due_accuracy: 0.5,
      title_pass_rate: 0.5,
      title_mean_f1: 0.5,
      latency_ms: { mean: 250, p50: 200, p95: 400, max: 400 },
    });
    expect(summary.failures).toEqual([scores[1], scores[2], scores[3]]);
  });

  it("handles no scores", () => {
    expect(summarize([])).toMatchObject({ total: 0, domain_accuracy: 0, latency_ms: { p50: 0 } });
  });
});

describe("runEval", () => {
  it("passes each case's now and tz and keeps input order", async () => {
    const calls: [string, string, string][] = [];
    const parseNote: ParseNote = async (text, now, tz) => {
      calls.push([text, now.toISOString(), tz]);
      if (text === "slow") await new Promise((r) => setTimeout(r, 10));
      return ok(text, "other", null);
    };
    const cases = [
      { ...CASE, text: "slow" },
      { ...CASE, text: "fast", tz: "Europe/London" },
    ];
    let t = 0;
    const scores = await runEval(parseNote, cases, { concurrency: 2, clock: () => (t += 7) });

    expect(calls).toContainEqual(["fast", "2026-12-10T18:00:00.000Z", "Europe/London"]);
    expect(scores.map((s) => s.case.text)).toEqual(["slow", "fast"]);
    expect(scores.every((s) => s.ms > 0)).toBe(true);
  });
});

describe("formatReport", () => {
  it("lists metrics and what went wrong per failure", () => {
    const report = formatReport(
      summarize([
        scoreCase(CASE, ok("Call mom", "personal", CASE.due), 100),
        scoreCase(CASE, ok("Phone dad", "school", null), 200),
        scoreCase(
          CASE,
          { ok: false, reason: "provider_error", message: "ECONNREFUSED", attempts: 1 },
          3,
        ),
      ]),
      "model @ here",
    );
    expect(report).toContain("model @ here");
    expect(report).toContain("domain         33%  (1/3)");
    expect(report).toContain("failures (2)");
    expect(report).toContain("domain  expected personal, got school");
    expect(report).toContain("due     expected 2026-12-11T20:00:00.000Z, got null");
    expect(report).toContain('title   expected "Call mom", got "Phone dad" (F1 0.00)');
    expect(report).toContain("parse failed (provider_error): ECONNREFUSED");
  });
});
