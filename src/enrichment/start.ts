import type { NotesRepository } from "../db/notes";
import type { ParseNote } from "../domain/parser";
import {
  createParseNote,
  createProvider,
  describeAppleAvailability,
  describeProvider,
  type AppleAvailability,
  type AppleRespond,
  type ProviderConfig,
} from "../llm";
import { mergedEnv, providerConfigFromLlmEnv, type LlmEnv } from "./config";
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
  /** Whether Apple's on-device model can run. Missing counts as "unsupported_platform". */
  appleAvailability?: () => Promise<AppleAvailability>;
  /** Runs Apple's on-device model (src-tauri/src/apple_llm.rs). */
  appleRespond?: AppleRespond;
  log?: (message: string) => void;
  /** Called after a note is enriched or marked failed. */
  onChange?: (id: string) => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Looks for a local Ollama with a chat model. With `save`, writes settings.json
 * pointing at it (first run only; never overwrites). Returns the settings text
 * to use, or null when nothing usable was found.
 */
async function ollamaSettings(
  deps: StartEnrichmentDeps,
  log: (message: string) => void,
  save: boolean,
): Promise<string | null> {
  const ollama = await deps.detectOllama();
  if (!ollama) {
    log(`no Ollama at ${OLLAMA_URL}`);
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
  if (!save) return text;
  try {
    await deps.createSettings(text);
    log(`found Ollama; saved settings.json with model ${model}`);
  } catch (err) {
    // Still use Ollama this session; the check runs again next launch.
    log(`found Ollama but could not save settings.json: ${message(err)}`);
  }
  return text;
}

/** Statuses that can change while the app runs (a setting, a download). */
const RECOVERABLE: readonly AppleAvailability[] = [
  "apple_intelligence_not_enabled",
  "model_not_ready",
  "unknown",
];

/** Thrown when Apple's model is wanted but can't run and there's no fallback. */
class AppleUnavailableError extends Error {
  constructor(readonly status: AppleAvailability) {
    super(describeAppleAvailability(status) ?? status);
  }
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

  /**
   * True while enrichment waits for Apple's model (disabled, or on a fallback):
   * the next saved note checks again, so turning Apple Intelligence on needs
   * no restart and nothing polls.
   */
  let waitingForApple = false;

  async function appleStatus(): Promise<AppleAvailability> {
    try {
      return deps.appleAvailability ? await deps.appleAvailability() : "unsupported_platform";
    } catch (err) {
      log(`could not check Apple's on-device model: ${message(err)}`);
      return "unknown";
    }
  }

  async function loadConfig(firstRun: boolean): Promise<ProviderConfig> {
    const env = await deps.loadLlmEnv();
    // Only a true first run may write settings.json: an existing file is the
    // user's, never something to replace.
    const isFirstRun = firstRun && env.settings === null;
    const merged = mergedEnv(env);
    // Nothing chosen anywhere: Apple's on-device model is the default.
    const nothingSet = !merged.FLOW_LLM_PROVIDER?.trim() && !merged.FLOW_LLM_MODEL?.trim();

    let config: ProviderConfig;
    if (nothingSet) {
      config = { provider: "apple" };
    } else {
      try {
        config = providerConfigFromLlmEnv(env);
      } catch (err) {
        if (!isFirstRun) throw err;
        const settings = await ollamaSettings(deps, log, true);
        if (settings === null) throw err;
        return providerConfigFromLlmEnv({ ...env, settings });
      }
    }
    waitingForApple = false;
    if (config.provider !== "apple") return config;

    const status = await appleStatus();
    if (status === "available") {
      if (isFirstRun) {
        try {
          await deps.createSettings(serializeSettings({ llm: { provider: "apple" } }));
          log("saved settings.json with Apple's on-device model");
        } catch (err) {
          log(`could not save settings.json: ${message(err)}`);
        }
      }
      return config;
    }

    // Apple's model can't run: use a local Ollama this session if there is
    // one (saved only on a first run where nothing was chosen).
    log(`Apple's on-device model is unavailable (${status}); looking for Ollama`);
    // Worth checking again only when the user or macOS can fix it.
    waitingForApple = RECOVERABLE.includes(status);
    const settings = await ollamaSettings(deps, log, isFirstRun && nothingSet);
    if (settings === null) throw new AppleUnavailableError(status);
    return providerConfigFromLlmEnv({ ...env, settings });
  }

  /** Switches back to Apple's model once it can run (see `waitingForApple`). */
  async function recheckApple() {
    if (!waitingForApple) return;
    if ((await appleStatus()) !== "available") return;
    log("Apple's on-device model is now available");
    await reload();
  }

  async function reload() {
    try {
      await switchTo(await loadConfig(false));
    } catch (err) {
      log(`kept the current provider; new settings failed: ${message(err)}`);
    }
  }

  async function switchTo(config: ProviderConfig) {
    parseNote = createParseNote(
      createProvider(config, deps.appleRespond ? { appleRespond: deps.appleRespond } : {}),
    );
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
      if (waitingForApple) {
        // Disabled notes stay pending; the reload's resume picks them up.
        void recheckApple().then(() => queue?.enqueue(id));
        return;
      }
      queue?.enqueue(id);
    },
    reload,
    async idle() {
      await queue?.idle();
    },
  };
}
