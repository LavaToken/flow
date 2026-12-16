import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { NOTE_SAVED_EVENT, NOTES_CHANGED_EVENT } from "../domain/events";

/** Hides the capture window (and, on macOS, returns focus to the previous app). */
export function hideCapture(): Promise<void> {
  return invoke("hide_capture");
}

/**
 * Calls `callback` whenever the capture window is shown or gains focus.
 * Returns an unsubscribe function, safe to call before listeners attach.
 */
export function onCaptureShown(callback: () => void): () => void {
  const unlisteners: (() => void)[] = [];
  let disposed = false;
  const keep = (unlisten: () => void) => {
    if (disposed) unlisten();
    else unlisteners.push(unlisten);
  };

  void listen("capture://shown", callback).then(keep);
  void getCurrentWindow()
    .onFocusChanged(({ payload: focused }) => {
      if (focused) callback();
    })
    .then(keep);

  return () => {
    disposed = true;
    unlisteners.forEach((unlisten) => unlisten());
  };
}

/** Tells other windows (the main list) that notes changed. Never throws. */
export function notifyNotesChanged(): void {
  emit(NOTES_CHANGED_EVENT).catch((err: unknown) => {
    console.warn("flow: could not send notes changed event", err);
  });
}

/** Tells the capture window (enrichment) that another window saved a note. Never throws. */
export function notifyNoteSaved(id: string): void {
  emit(NOTE_SAVED_EVENT, { id }).catch((err: unknown) => {
    console.warn("flow: could not send note saved event", err);
  });
}

/** Calls `callback` with the id of each note another window saves. */
export function onNoteSaved(callback: (id: string) => void): void {
  void listen<{ id: string }>(NOTE_SAVED_EVENT, ({ payload }) => callback(payload.id));
}

/** Calls `callback` each time any window reports changed notes (this one included). */
export function onNotesChangedEvent(callback: () => void): void {
  void listen(NOTES_CHANGED_EVENT, callback);
}
