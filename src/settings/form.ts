import { DEFAULT_ANTHROPIC_MODEL } from "../llm/anthropicModel";
import type { ProviderName, Settings } from "../enrichment/settings";
import { digestSettings, type DigestSettings } from "../notifications/digest";
import { confirmDeleteSetting, withConfirmDelete } from "./confirmDelete";
import { DEFAULT_HOTKEY } from "./hotkey";

/** What the settings screen edits, all saved by Save. The API key is handled apart (keychain). */
export interface SettingsForm {
  provider: ProviderName;
  base_url: string;
  model: string;
  hotkey: string;
  digest: DigestSettings;
  confirm_delete: boolean;
  /** Kept by the OS, not settings.json; null if it couldn't say. */
  launch_at_login: boolean | null;
}

export function formFromSettings(settings: Settings): SettingsForm {
  return {
    // Apple's on-device model is the default when no provider is chosen.
    provider: settings.llm?.provider ?? "apple",
    base_url: settings.llm?.base_url ?? "",
    model: settings.llm?.model ?? "",
    hotkey: settings.capture?.hotkey ?? DEFAULT_HOTKEY,
    digest: digestSettings(settings),
    confirm_delete: confirmDeleteSetting(settings),
    launch_at_login: null,
  };
}

/** Whether `form` picks another model setup than `settings`. */
export function modelChanged(settings: Settings, form: SettingsForm): boolean {
  const was = formFromSettings(settings);
  return (["provider", "base_url", "model"] as const).some((k) => form[k].trim() !== was[k]);
}

/** A problem with the model fields that blocks saving them, or null. */
export function validateForm(
  form: Pick<SettingsForm, "provider" | "base_url" | "model">,
): string | null {
  if (form.provider === "openai-compatible") {
    if (!form.model.trim()) return "Enter a model, e.g. llama3.2.";
    const url = form.base_url.trim();
    if (url) {
      try {
        const { protocol } = new URL(url);
        if (protocol !== "http:" && protocol !== "https:") throw new Error(protocol);
      } catch {
        return "Base URL must be an http(s) URL, e.g. http://localhost:11434/v1.";
      }
    }
  }
  return null;
}

/**
 * `settings` with the form applied. Fields the screen doesn't show
 * (response_format, timeout_ms, effort) are kept; an empty field is removed so
 * the default applies. The default hotkey isn't written. What didn't change is left
 * as it is in the file, so saving a digest time never picks a provider.
 */
export function applyForm(settings: Settings, form: SettingsForm): Settings {
  const was = formFromSettings(settings);
  let next: Settings = { ...settings };
  if (modelChanged(settings, form)) {
    const base_url = form.base_url.trim();
    const model = form.model.trim();
    const llm: NonNullable<Settings["llm"]> = {
      ...settings.llm,
      provider: form.provider,
      base_url,
      model,
    };
    // An empty field is left out so the default applies.
    if (!base_url) delete llm.base_url;
    if (!model) delete llm.model;
    next.llm = llm;
  }
  if (form.hotkey !== was.hotkey) next = withHotkey(next, form.hotkey);
  if (form.digest.enabled !== was.digest.enabled || form.digest.time !== was.digest.time) {
    next = { ...next, digest: form.digest };
  }
  if (form.confirm_delete !== was.confirm_delete) {
    next = withConfirmDelete(next, form.confirm_delete);
  }
  return next;
}

/** `settings` with the capture shortcut set; the default one isn't written. */
export function withHotkey(settings: Settings, hotkey: string): Settings {
  const capture = { ...settings.capture };
  if (hotkey === DEFAULT_HOTKEY) delete capture.hotkey;
  else capture.hotkey = hotkey;

  const next: Settings = { ...settings };
  if (Object.keys(capture).length > 0) next.capture = capture;
  else delete next.capture;
  return next;
}

/** Placeholder for the model field: what the provider uses when it's empty. */
export function modelPlaceholder(provider: ProviderName): string {
  return provider === "anthropic" ? DEFAULT_ANTHROPIC_MODEL : "llama3.2";
}
