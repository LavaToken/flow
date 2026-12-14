import type { NotesRepository } from "../db/notes";
import { createParseNote, createProvider, describeProvider } from "../llm";
import { providerConfigFromLlmEnv, type LlmEnv } from "./config";
import { createEnrichmentQueue, type EnrichmentQueue } from "./queue";

export interface StartEnrichmentDeps {
  notes: NotesRepository;
  loadLlmEnv: () => Promise<LlmEnv>;
  log?: (message: string) => void;
}

/**
 * Builds the queue from the configured provider and resumes unfinished notes.
 * Returns null when no provider is configured: notes then stay `pending`
 * and are picked up on a later start.
 */
export async function startEnrichment({
  notes,
  loadLlmEnv,
  log = (message) => console.warn(`flow enrichment: ${message}`),
}: StartEnrichmentDeps): Promise<EnrichmentQueue | null> {
  let config;
  try {
    config = providerConfigFromLlmEnv(await loadLlmEnv());
  } catch (err) {
    log(`disabled: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }

  const queue = createEnrichmentQueue({
    notes,
    parseNote: createParseNote(createProvider(config)),
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    log,
  });
  const resumed = await queue.resume();
  log(`using ${describeProvider(config)}; resumed ${resumed} note(s)`);
  return queue;
}
