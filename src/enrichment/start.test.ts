// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createNotesRepository } from "../db/notes";
import { createTestDriver } from "../test/sqliteDriver";
import type { LlmEnv } from "./config";
import { startEnrichment, type StartEnrichmentDeps } from "./start";

const EMPTY: LlmEnv = { env: {}, dotenv: null, settings: null, api_keys: {} };

function setup(overrides: Partial<StartEnrichmentDeps> = {}) {
  const notes = createNotesRepository(createTestDriver().driver);
  const log = vi.fn();
  const createSettings = vi.fn<(contents: string) => Promise<void>>(async () => {});
  const detectOllama = vi.fn(async (): Promise<{ models: string[] } | null> => null);
  const deps: StartEnrichmentDeps = {
    notes,
    loadLlmEnv: async () => EMPTY,
    createSettings,
    detectOllama,
    log,
    ...overrides,
  };
  return { deps, notes, log, createSettings, detectOllama };
}

describe("startEnrichment", () => {
  it("uses existing config without probing for Ollama", async () => {
    const { deps, detectOllama, createSettings } = setup({
      loadLlmEnv: async () => ({ ...EMPTY, dotenv: "FLOW_LLM_MODEL=llama3.2" }),
    });
    expect((await startEnrichment(deps)).enabled).toBe(true);
    expect(detectOllama).not.toHaveBeenCalled();
    expect(createSettings).not.toHaveBeenCalled();
  });

  it("on first run saves settings for a local Ollama and starts", async () => {
    const { deps, createSettings, log } = setup({
      detectOllama: async () => ({ models: ["nomic-embed-text:latest", "llama3.2:latest"] }),
    });

    expect((await startEnrichment(deps)).enabled).toBe(true);
    expect(createSettings).toHaveBeenCalledTimes(1);
    expect(JSON.parse(createSettings.mock.calls[0]?.[0] ?? "")).toEqual({
      llm: {
        provider: "openai-compatible",
        base_url: "http://localhost:11434/v1",
        model: "llama3.2:latest",
      },
    });
    expect(log).toHaveBeenCalledWith(
      "using llama3.2:latest @ http://localhost:11434/v1; resumed 0 note(s)",
    );
  });

  it("still uses a found Ollama when settings.json can't be written", async () => {
    const { deps, log } = setup({
      detectOllama: async () => ({ models: ["llama3.2:latest"] }),
      createSettings: () => Promise.reject(new Error("read-only")),
    });
    expect((await startEnrichment(deps)).enabled).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("could not save settings.json"));
  });

  it("returns null and leaves notes pending when nothing is configured or found", async () => {
    const { deps, notes, log, createSettings } = setup();
    await notes.create("call mom", { id: "n1" });

    expect((await startEnrichment(deps)).enabled).toBe(false);
    expect(createSettings).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^disabled: .*FLOW_LLM_MODEL/));
    expect((await notes.get("n1"))?.enrichment_status).toBe("pending");
  });

  it("returns null when Ollama has no chat models", async () => {
    const { deps, createSettings } = setup({
      detectOllama: async () => ({ models: ["nomic-embed-text:latest"] }),
    });
    expect((await startEnrichment(deps)).enabled).toBe(false);
    expect(createSettings).not.toHaveBeenCalled();
  });

  it("never replaces an invalid settings.json", async () => {
    const { deps, detectOllama, createSettings, log } = setup({
      loadLlmEnv: async () => ({ ...EMPTY, settings: `{"llm":{"model":""}}` }),
      detectOllama: async () => ({ models: ["llama3.2:latest"] }),
    });
    expect((await startEnrichment(deps)).enabled).toBe(false);
    expect(detectOllama).not.toHaveBeenCalled();
    expect(createSettings).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/^disabled: settings\.json: llm\.model/),
    );
  });

  it("returns null when the settings can't be loaded", async () => {
    const { deps } = setup({ loadLlmEnv: () => Promise.reject(new Error("no ipc")) });
    expect((await startEnrichment(deps)).enabled).toBe(false);
  });

  it("reload switches on a provider saved later", async () => {
    let env: LlmEnv = EMPTY;
    const { deps, detectOllama } = setup({ loadLlmEnv: async () => env });
    const enrichment = await startEnrichment(deps);
    expect(enrichment.enabled).toBe(false);
    expect(detectOllama).toHaveBeenCalledTimes(1);

    env = { ...EMPTY, settings: JSON.stringify({ llm: { model: "m", base_url: "http://x/v1" } }) };
    await enrichment.reload();
    expect(enrichment.enabled).toBe(true);
    // A reload never probes or writes first-run settings.
    expect(detectOllama).toHaveBeenCalledTimes(1);
  });

  it("reload keeps the current provider when the new settings are broken", async () => {
    let env: LlmEnv = { ...EMPTY, dotenv: "FLOW_LLM_MODEL=llama3.2" };
    const { deps, log } = setup({ loadLlmEnv: async () => env });
    const enrichment = await startEnrichment(deps);
    env = { ...EMPTY, settings: "{" };
    await enrichment.reload();
    expect(enrichment.enabled).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^kept the current provider/));
  });
});
