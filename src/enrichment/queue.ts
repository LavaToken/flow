import type { ParseNote } from "../domain/parser";
import type { NotesRepository } from "../db/notes";

/** Attempts per note when the provider keeps failing (network, timeout, HTTP error). */
export const MAX_PROVIDER_ATTEMPTS = 5;
export const BASE_DELAY_MS = 2_000;
export const MAX_DELAY_MS = 60_000;

/** Delay before retry number `attempt` (1-based): 2s, 4s, 8s, … capped at MAX_DELAY_MS. */
export function backoffDelay(attempt: number, baseMs = BASE_DELAY_MS, maxMs = MAX_DELAY_MS) {
  return Math.min(maxMs, baseMs * 2 ** (attempt - 1));
}

export interface EnrichmentQueueDeps {
  notes: Pick<NotesRepository, "get" | "listUnenriched" | "completeEnrichment" | "failEnrichment">;
  parseNote: ParseNote;
  /** IANA zone used to read dates in the note, e.g. the user's current zone. */
  timeZone: () => string;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
  /** Called after a note is marked done or failed. */
  onChange?: (id: string) => void;
  /** Called with why a note was marked failed, or null once it is sorted. */
  onResult?: (id: string, failure: string | null) => void;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export interface EnrichmentQueue {
  /** Queues a saved note. Ignores ids already queued or in progress. */
  enqueue(id: string): void;
  /** Queues every `pending` or `failed` note (oldest first). Returns how many were queued. */
  resume(): Promise<number>;
  /** True after the provider failed a note, until it answers again. */
  readonly down: boolean;
  /**
   * While the provider is down, tries one waiting note, once. If that works the
   * rest are queued again. Does nothing while it is up.
   */
  retry(): Promise<void>;
  /** Resolves once the queue is empty. */
  idle(): Promise<void>;
}

/**
 * Runs `parse_note` on saved notes in the background, one at a time.
 *
 * - Success: writes title, domain, due, due_confidence and marks the note `done`.
 * - Provider errors: retried with exponential backoff, then marked `failed`. The
 *   provider then counts as down: later notes get one try each, and the first
 *   that works queues every waiting note again.
 * - Invalid model output / input: marked `failed` at once (parse_note already retried).
 *
 * raw_text is never written. Dates are read relative to the note's `created_at`,
 * so "due fri" means the Friday after capture even if enrichment runs later.
 */
export function createEnrichmentQueue(deps: EnrichmentQueueDeps): EnrichmentQueue {
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = deps.log ?? ((message) => console.warn(`flow enrichment: ${message}`));
  const maxAttempts = deps.maxAttempts ?? MAX_PROVIDER_ATTEMPTS;
  const baseDelayMs = deps.baseDelayMs ?? BASE_DELAY_MS;
  const maxDelayMs = deps.maxDelayMs ?? MAX_DELAY_MS;

  const waiting: string[] = [];
  const known = new Set<string>();
  let draining: Promise<void> | null = null;
  let down = false;

  async function enrich(id: string): Promise<void> {
    const note = await deps.notes.get(id);
    if (!note || note.enrichment_status === "done") return;

    for (let attempt = 1; ; attempt++) {
      const result = await deps.parseNote(
        note.raw_text,
        new Date(note.created_at),
        deps.timeZone(),
      );
      if (result.ok) {
        await deps.notes.completeEnrichment(id, result.note);
        deps.onResult?.(id, null);
        deps.onChange?.(id);
        if (down) {
          down = false;
          await resume();
        }
        return;
      }
      const unreachable = result.reason === "provider_error";
      const retry = unreachable && !down && attempt < maxAttempts;
      log(`note ${id} attempt ${attempt}: ${result.reason}: ${result.message}`);
      if (!retry) {
        if (unreachable) down = true;
        await deps.notes.failEnrichment(id);
        deps.onResult?.(id, result.message);
        deps.onChange?.(id);
        return;
      }
      await sleep(backoffDelay(attempt, baseDelayMs, maxDelayMs));
    }
  }

  async function drain(): Promise<void> {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      try {
        await enrich(id);
      } catch (err) {
        // A storage error: leave the note as it is so the next resume picks it up.
        log(`note ${id}: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        known.delete(id);
      }
    }
  }

  function enqueue(id: string) {
    if (known.has(id)) return;
    known.add(id);
    waiting.push(id);
    kick();
  }

  function kick() {
    if (draining) return;
    draining = drain().finally(() => {
      draining = null;
      // An id may have arrived after the loop saw an empty queue.
      if (waiting.length > 0) kick();
    });
  }

  async function resume() {
    const notes = await deps.notes.listUnenriched();
    notes.forEach((n) => enqueue(n.id));
    return notes.length;
  }

  return {
    enqueue,
    resume,
    get down() {
      return down;
    },
    async retry() {
      if (!down) return;
      const newest = (await deps.notes.listUnenriched()).at(-1);
      if (newest) enqueue(newest.id);
      // Nothing left to try it with: assume it is back until a note says otherwise.
      else down = false;
    },
    async idle() {
      while (draining) await draining;
    },
  };
}
