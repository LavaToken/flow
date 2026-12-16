import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { MINI_SHOWN_EVENT } from "../domain/events";

/** Width of the crop-out window in points (matches `tauri.conf.json`). */
export const MINI_WIDTH = 300;

/** Swaps the main window for the small always-on-top window (see src-tauri/src/mini.rs). */
export function cropOut(): Promise<void> {
  return invoke("crop_out_main");
}

/** Swaps the crop-out window back for the main window. */
export function expandMini(): Promise<void> {
  return invoke("expand_mini");
}

/** Calls `callback` each time the crop-out window is shown. Returns an unsubscribe function. */
export function onMiniShown(callback: () => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void listen(MINI_SHOWN_EVENT, callback).then((u) => {
    if (disposed) u();
    else unlisten = u;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/** Sizes the window to its content (`height` in points). Never throws. */
export function fitMiniHeight(height: number): void {
  getCurrentWindow()
    .setSize(new LogicalSize(MINI_WIDTH, Math.ceil(height)))
    .catch((err: unknown) => {
      console.warn("flow: could not size the crop-out window", err);
    });
}
