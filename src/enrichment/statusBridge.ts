import { emit, listen } from "@tauri-apps/api/event";
import { MODEL_CHECK_EVENT, MODEL_STATUS_EVENT } from "../domain/events";
import type { ModelStatus } from "./status";

/** The capture window (where enrichment runs) tells the others whether notes can be sorted. */

function send(event: string, payload?: unknown): void {
  emit(event, payload).catch((err: unknown) => {
    console.warn(`flow: could not send ${event}`, err);
  });
}

function subscribe(event: string, callback: (payload: ModelStatus) => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void listen<ModelStatus>(event, ({ payload }) => callback(payload)).then((u) => {
    if (disposed) u();
    else unlisten = u;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export const reportModelStatus = (status: ModelStatus) => send(MODEL_STATUS_EVENT, status);
export const onModelStatus = (callback: (status: ModelStatus) => void) =>
  subscribe(MODEL_STATUS_EVENT, callback);

/** Asks the capture window to look for a model again if there is none, and to report. */
export const requestModelCheck = () => send(MODEL_CHECK_EVENT);
export const onModelCheckRequested = (callback: () => void) =>
  subscribe(MODEL_CHECK_EVENT, () => callback());
