import type { NotesRepository } from "../db/notes";
import type { ParseNote } from "../domain/parser";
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

/** Background enrichment, with a provider that can change while the app runs. */
export interface Enrichment {
  /** False while no provider is configured; saved notes then wait as `pending`. */
  readonly enabled: boolean;
  /** Queues a saved note (ignored while disabled; it is picked up on a later start or reload). */
  enqueue(id: string): void;
  /**
   * Rereads the provider settings (after the settings screen saves), switches
   * provider, and retries `pending` and `failed` notes. Keeps the current
   * provider if the new settings can't be loaded.
   */
  reload(): Promise<void>;
  /** Resolves once queued notes are done (for tests). */
  idle(): Promise<void>;
}

/**
 * Builds the queue from the configured provider and resumes unfinished notes.
 * With no provider, notes stay `pending` until a later start or `reload()`.
 */
export async function startEnrichment(deps: StartEnrichmentDeps): Promise<Enrichment> {
  const log = deps.log ?? ((m: string) => console.warn(`flow enrichment: ${m}`));
  let parseNote: ParseNote | null = null;
  let queue: EnrichmentQueue | null = null;

  async function loadConfig(firstRun: boolean): Promise<ProviderConfig> {
    const env = await deps.loadLlmEnv();
    try {
      return providerConfigFromLlmEnv(env);
    } catch (err) {
      // Only probe on a true first run: an existing settings.json that fails
      // to load is the user's to fix, never something to replace.
      if (!firstRun || env.settings !== null) throw err;
      const settings = await firstRunSettings(deps, log);
      if (settings === null) throw err;
      return providerConfigFromLlmEnv({ ...env, settings });
    }
  }

  async function switchTo(config: ProviderConfig) {
    parseNote = createParseNote(createProvider(config));
    queue ??= createEnrichmentQueue({
      notes: deps.notes,
      // Always the current provider, so a reload applies to notes already queued.
      parseNote: (text, now, tz) =>
        parseNote
          ? parseNote(text, now, tz)
          : Promise.resolve({
              ok: false,
              reason: "provider_error",
              message: "no provider",
              attempts: 0,
            }),
      timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      log,
      ...(deps.onChange ? { onChange: deps.onChange } : {}),
    });
    const resumed = await queue.resume();
    log(`using ${describeProvider(config)}; resumed ${resumed} note(s)`);
  }

  try {
    await switchTo(await loadConfig(true));
  } catch (err) {
    log(`disabled: ${message(err)}`);
  }

  return {
    get enabled() {
      return queue !== null;
    },
    enqueue(id) {
      queue?.enqueue(id);
    },
    async reload() {
      try {
        await switchTo(await loadConfig(false));
      } catch (err) {
        log(`kept the current provider; new settings failed: ${message(err)}`);
      }
    },
    async idle() {
      await queue?.idle();
    },
  };
}
