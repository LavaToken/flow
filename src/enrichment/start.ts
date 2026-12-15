import type { NotesRepository } from "../db/notes";
import { createParseNote, createProvider, describeProvider, type ProviderConfig } from "../llm";
import { providerConfigFromLlmEnv, type LlmEnv } from "./config";
import { OLLAMA_URL, pickOllamaModel } from "./ollama";
import { serializeSettings, type Settings } from "./settings";
import { createEnrichmentQueue, type EnrichmentQueue } from "./queue";

export interface StartEnrichmentDeps {
  notes: NotesRepository;
  loadLlmEnv: () => Promise<LlmEnv>;
  /** Writes settings.json if it doesn't exist yet (never overwrites). */
  createSettings: (contents: string) => Promise<void>;
  /** Lists local Ollama models, or null when Ollama isn't running. */
  detectOllama: () => Promise<{ models: string[] } | null>;
  log?: (message: string) => void;
  /** Called after a note is enriched or marked failed. */
  onChange?: (id: string) => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * First run: with no settings.json and no FLOW_LLM_* config, look for a local
 * Ollama and save settings pointing at it. Returns the settings text written,
 * or null when nothing usable was found.
 */
async function firstRunSettings(
  deps: StartEnrichmentDeps,
  log: (message: string) => void,
): Promise<string | null> {
  const ollama = await deps.detectOllama();
  if (!ollama) {
    log(`no provider configured and no Ollama at ${OLLAMA_URL}`);
    return null;
  }
  const model = pickOllamaModel(ollama.models);
  if (!model) {
    log(`Ollama is running at ${OLLAMA_URL} but has no chat models (try: ollama pull llama3.2)`);
    return null;
  }
  const settings: Settings = {
    llm: { provider: "openai-compatible", base_url: `${OLLAMA_URL}/v1`, model },
  };
  const text = serializeSettings(settings);
  try {
    await deps.createSettings(text);
    log(`found Ollama; saved settings.json with model ${model}`);
  } catch (err) {
    // Still use Ollama this session; the check runs again next launch.
    log(`found Ollama but could not save settings.json: ${message(err)}`);
  }
  return text;
}

/**
 * Builds the queue from the configured provider and resumes unfinished notes.
 * Returns null when no provider can be configured: notes then stay `pending`
 * and are picked up on a later start.
 */
export async function startEnrichment(deps: StartEnrichmentDeps): Promise<EnrichmentQueue | null> {
  const log = deps.log ?? ((m: string) => console.warn(`flow enrichment: ${m}`));

  let config: ProviderConfig;
  try {
    const env = await deps.loadLlmEnv();
    try {
      config = providerConfigFromLlmEnv(env);
    } catch (err) {
      // Only probe on a true first run: an existing settings.json that fails
      // to load is the user's to fix, never something to replace.
      if (env.settings !== null) throw err;
      const settings = await firstRunSettings(deps, log);
      if (settings === null) throw err;
      config = providerConfigFromLlmEnv({ ...env, settings });
    }
  } catch (err) {
    log(`disabled: ${message(err)}`);
    return null;
  }

  const queue = createEnrichmentQueue({
    notes: deps.notes,
    parseNote: createParseNote(createProvider(config)),
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    log,
    ...(deps.onChange ? { onChange: deps.onChange } : {}),
  });
  const resumed = await queue.resume();
  log(`using ${describeProvider(config)}; resumed ${resumed} note(s)`);
  return queue;
}
