import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { SETTINGS_CHANGED_EVENT, SETTINGS_SHOWN_EVENT } from "../domain/events";
import type { ProviderName } from "../enrichment/settings";

export { loadLlmEnv } from "../enrichment/bridge";

/** Replaces settings.json (see settings.rs). */
export function saveSettings(contents: string): Promise<void> {
  return invoke("save_settings", { contents });
}

/** Saves the provider's API key in the OS keychain (see keychain.rs). */
export function setApiKey(provider: ProviderName, key: string): Promise<void> {
  return invoke("set_api_key", { provider, key });
}

export function deleteApiKey(provider: ProviderName): Promise<void> {
  return invoke("delete_api_key", { provider });
}

/** The capture hotkey in use, or null if none could be registered (see hotkey.rs). */
export function captureHotkey(): Promise<string | null> {
  return invoke<string | null>("capture_hotkey");
}

/** Registers a new capture hotkey; rejects (keeping the old one) if it can't. */
export function setCaptureHotkey(accelerator: string): Promise<void> {
  return invoke("set_capture_hotkey", { accelerator });
}

/** Pauses the capture hotkey while a new one is recorded. */
export function suspendCaptureHotkey(suspended: boolean): Promise<void> {
  return invoke("suspend_capture_hotkey", { suspended });
}

export function launchAtLogin(): Promise<boolean> {
  return invoke<boolean>("launch_at_login");
}

export function setLaunchAtLogin(enabled: boolean): Promise<void> {
  return invoke("set_launch_at_login", { enabled });
}

/** Opens the settings window (see main_window.rs). */
export function openSettings(): void {
  invoke("open_settings").catch((err: unknown) => {
    console.warn("flow: could not open settings", err);
  });
}

/** Tells the other windows to reread settings. Never throws. */
export function notifySettingsChanged(): void {
  emit(SETTINGS_CHANGED_EVENT).catch((err: unknown) => {
    console.warn("flow: could not send settings changed event", err);
  });
}

function subscribe(event: string, callback: () => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void listen(event, callback).then((u) => {
    if (disposed) u();
    else unlisten = u;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/** Calls `callback` after settings are saved. Returns an unsubscribe function. */
export function onSettingsChanged(callback: () => void): () => void {
  return subscribe(SETTINGS_CHANGED_EVENT, callback);
}

/** Calls `callback` each time the settings window is opened. */
export function onSettingsShown(callback: () => void): () => void {
  return subscribe(SETTINGS_SHOWN_EVENT, callback);
}
