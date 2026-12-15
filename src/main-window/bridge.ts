import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { NOTES_CHANGED_EVENT } from "../domain/events";

/**
 * Calls `callback` when another window reports changed notes or this window
 * gains focus. Returns an unsubscribe function, safe to call before listeners attach.
 */
export function onNotesChanged(callback: () => void): () => void {
  const unlisteners: (() => void)[] = [];
  let disposed = false;
  const keep = (unlisten: () => void) => {
    if (disposed) unlisten();
    else unlisteners.push(unlisten);
  };

  void listen(NOTES_CHANGED_EVENT, callback).then(keep);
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
