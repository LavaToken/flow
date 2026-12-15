import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { NOTES_CHANGED_EVENT } from "../domain/events";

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
