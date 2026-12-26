import { DEFAULT_ANTHROPIC_MODEL } from "../llm/anthropicModel";
import type { ProviderName, Settings } from "../enrichment/settings";
import { DEFAULT_HOTKEY } from "./hotkey";

/** The fields the settings screen edits. The API key is handled apart (keychain). */
export interface SettingsForm {
  provider: ProviderName;
  base_url: string;
  model: string;
  hotkey: string;
}

export function formFromSettings(settings: Settings): SettingsForm {
  return {
    // Apple's on-device model is the default when no provider is chosen.
    provider: settings.llm?.provider ?? "apple",
    base_url: settings.llm?.base_url ?? "",
    model: settings.llm?.model ?? "",
    hotkey: settings.capture?.hotkey ?? DEFAULT_HOTKEY,
  };
}

/** A problem that blocks saving, or null. */
export function validateForm(form: SettingsForm): string | null {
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
 * the default applies. The default hotkey isn't written.
 */
export function applyForm(settings: Settings, form: SettingsForm): Settings {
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

  const capture = { ...settings.capture };
  if (form.hotkey === DEFAULT_HOTKEY) delete capture.hotkey;
  else capture.hotkey = form.hotkey;

  const next: Settings = { ...settings, llm };
  if (Object.keys(capture).length > 0) next.capture = capture;
  else delete next.capture;
  return next;
}

/** Placeholder for the model field: what the provider uses when it's empty. */
export function modelPlaceholder(provider: ProviderName): string {
  return provider === "anthropic" ? DEFAULT_ANTHROPIC_MODEL : "llama3.2";
}
