import { useCallback, useEffect, useMemo, useState } from "react";
import { findOverrides, parseDotenv, type LlmEnv, type Override } from "../enrichment/config";
import { describeAppleAvailability, type AppleAvailability } from "../llm/apple";
import {
  parseSettings,
  serializeSettings,
  type ProviderName,
  type Settings,
} from "../enrichment/settings";
import {
  applyForm,
  formFromSettings,
  modelChanged,
  modelPlaceholder,
  validateForm,
  type SettingsForm,
} from "./form";
import { acceleratorFromKeyPress, DEFAULT_HOTKEY, formatHotkey } from "./hotkey";
import { DataSettings, type DataSettingsProps } from "./DataSettings";
import { DigestSettings } from "./DigestSettings";
import { ModelStatusRow, type ModelStatusRowProps } from "./ModelStatusRow";
import { NotificationSettings, type NotificationSettingsProps } from "./NotificationSettings";
import { Select, type SelectOption } from "./Select";
import "./settings.css";

/** Everything the view shows, read fresh each time it opens. */
export interface SettingsSnapshot {
  llmEnv: LlmEnv;
  /** The capture hotkey in use, or null if none could be registered. */
  hotkey: string | null;
  /** Whether flow opens at login, or null if the OS couldn't say. */
  launchAtLogin: boolean | null;
}

export interface SettingsViewProps {
  load: () => Promise<SettingsSnapshot>;
  saveSettings: (contents: string) => Promise<void>;
  setApiKey: (provider: ProviderName, key: string) => Promise<void>;
  deleteApiKey: (provider: ProviderName) => Promise<void>;
  setHotkey: (accelerator: string) => Promise<void>;
  suspendHotkey: (suspended: boolean) => Promise<void>;
  setLaunchAtLogin: (enabled: boolean) => Promise<void>;
  /** Tells enrichment and the main window to reread settings. */
  notifyChanged: () => void;
  /**
   * Subscribes to "settings were opened again" while this view stays mounted;
   * returns an unsubscribe function. The view loads fresh each time it mounts.
   */
  onShown?: (callback: () => void) => () => void;
  /** Local Ollama models, offered as suggestions for the model field. */
  listModels?: () => Promise<string[]>;
  /** Whether Apple's on-device model can run on this Mac, or why not. */
  appleAvailability?: () => Promise<AppleAvailability>;
  /** Opens System Settings where Apple Intelligence is turned on. */
  openAppleSettings?: () => Promise<void>;
  /** Reminder notifications: status and permission. No section without it. */
  notifications?: NotificationSettingsProps;
  /** Export, backups and import. No section without it. */
  data?: DataSettingsProps;
  /** Whether the model answers, with "Check again". No row without it. */
  model?: ModelStatusRowProps;
  /** Hears whether there are unsaved changes, so leaving can ask first. */
  onDirtyChange?: (dirty: boolean) => void;
}

const PROVIDER_OPTIONS: readonly SelectOption<ProviderName>[] = [
  { value: "apple", label: "Apple Intelligence", detail: "On this Mac, nothing leaves it" },
  {
    value: "openai-compatible",
    label: "OpenAI-compatible",
    detail: "Ollama, LM Studio, OpenAI, OpenRouter",
  },
  { value: "anthropic", label: "Anthropic", detail: "Claude, with your API key" },
];

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function AppleStatus({
  status,
  onOpenSettings,
}: {
  status: AppleAvailability | null;
  onOpenSettings: (() => void) | undefined;
}) {
  if (status === null) return null;
  const problem = describeAppleAvailability(status);
  if (!problem) {
    return (
      <p className="settings-note" role="status">
        Ready. Notes are sorted on this Mac, with nothing to download and no account.
      </p>
    );
  }
  return (
    <p className="settings-note settings-warning" role="status">
      {problem} Until then flow uses Ollama if it&apos;s running.
      {status === "apple_intelligence_not_enabled" && onOpenSettings && (
        <>
          {" "}
          <button type="button" className="settings-link" onClick={onOpenSettings}>
            Open System Settings
          </button>
        </>
      )}
    </p>
  );
}

function OverrideNote({
  override,
  value,
}: {
  override: Override | undefined;
  value?: string | undefined;
}) {
  if (!override) return null;
  const where = override.source === "env" ? "an environment variable" : ".env.local";
  return (
    <p className="settings-note">
      In use: {override.variable} from {where}
      {value ? ` (${value})` : ""}, which overrides this setting.
    </p>
  );
}

export function SettingsView(props: SettingsViewProps) {
  const { load, onShown, listModels, appleAvailability } = props;
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [form, setForm] = useState<SettingsForm>(formFromSettings({}));
  /** The form as loaded, to tell whether anything changed. */
  const [initial, setInitial] = useState<SettingsForm>(formFromSettings({}));
  const [apiKey, setApiKeyInput] = useState("");
  const [recording, setRecording] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [apple, setApple] = useState<AppleAvailability | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((next: SettingsSnapshot) => {
    let parsed: Settings = {};
    let problem: string | null = null;
    if (next.llmEnv.settings !== null) {
      try {
        parsed = parseSettings(next.llmEnv.settings);
      } catch (err) {
        problem = message(err);
      }
    }
    setSnapshot(next);
    setSettings(parsed);
    setFileError(problem);
    // Show the hotkey actually in use (the saved one may have failed to register).
    const loaded = {
      ...formFromSettings(parsed),
      ...(next.hotkey ? { hotkey: next.hotkey } : {}),
      launch_at_login: next.launchAtLogin,
    };
    setForm(loaded);
    setInitial(loaded);
    setApiKeyInput("");
  }, []);

  const reload = useCallback(
    () =>
      load().then(apply, (err: unknown) => {
        setError(`Couldn't load settings: ${message(err)}`);
      }),
    [load, apply],
  );

  useEffect(() => {
    load().then(apply, (err: unknown) => {
      setError(`Couldn't load settings: ${message(err)}`);
    });
    return onShown?.(() => {
      setStatus(null);
      setError(null);
      void reload();
    });
  }, [load, apply, reload, onShown]);

  useEffect(() => {
    listModels?.().then(setModels, () => setModels([]));
  }, [listModels]);

  // Checked on open and whenever settings are shown again (e.g. after the
  // user turned Apple Intelligence on). Never polled.
  const checkApple = useCallback(() => {
    appleAvailability?.().then(setApple, () => setApple("unknown"));
  }, [appleAvailability]);
  useEffect(() => {
    checkApple();
    return onShown?.(checkApple);
  }, [checkApple, onShown]);

  const { suspendHotkey } = props;
  const stopRecording = useCallback(() => setRecording(false), []);

  useEffect(() => {
    if (!recording) return;
    function onKeyDown(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (event.key === "Escape" && plain) {
        stopRecording();
        return;
      }
      const accelerator = acceleratorFromKeyPress(event);
      if (!accelerator) return;
      stopRecording();
      setForm((f) => ({ ...f, hotkey: accelerator }));
    }
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", stopRecording);
    window.addEventListener("pointerdown", stopRecording);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", stopRecording);
      window.removeEventListener("pointerdown", stopRecording);
      // However recording ends, closing settings included, the shortcut works again.
      void suspendHotkey(false).catch((err: unknown) => setError(message(err)));
    };
  }, [recording, stopRecording, suspendHotkey]);

  function startRecording() {
    setError(null);
    setRecording(true);
    void suspendHotkey(true).catch((err: unknown) => setError(message(err)));
  }

  const overrides = useMemo(
    () => (snapshot ? findOverrides(snapshot.llmEnv, form.provider) : {}),
    [snapshot, form.provider],
  );
  const overrideValue = (o: Override | undefined) => {
    if (!o || !snapshot) return undefined;
    const source =
      o.source === "env" ? snapshot.llmEnv.env : parseDotenv(snapshot.llmEnv.dotenv ?? "");
    return source[o.variable];
  };
  const hasStoredKey = snapshot ? Boolean(snapshot.llmEnv.api_keys[form.provider]) : false;
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || apiKey.trim() !== "";

  const { onDirtyChange } = props;
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  /** Saves everything changed here. What couldn't be saved stays in the form, with the reason. */
  async function save() {
    setStatus(null);
    setError(null);
    const key = apiKey.trim();
    const problem = modelChanged(settings, form) || key ? validateForm(form) : null;
    if (problem) {
      setError(problem);
      return;
    }
    if (fileError) {
      setError(`Fix settings.json first: ${fileError}`);
      return;
    }
    setBusy(true);
    // The shortcut in use can differ from the saved one (it was taken): only a new pick is saved.
    const newHotkey = form.hotkey === initial.hotkey ? null : form.hotkey;
    const next = applyForm(settings, {
      ...form,
      hotkey: newHotkey ?? formFromSettings(settings).hotkey,
    });
    try {
      if (newHotkey) {
        try {
          await props.setHotkey(newHotkey);
        } catch (err) {
          throw new Error(
            `Couldn't use ${formatHotkey(newHotkey)}: ${message(err)}. Another app may own it.`,
            { cause: err },
          );
        }
      }
      try {
        await props.saveSettings(serializeSettings(next));
      } catch (err) {
        const previous = snapshot?.hotkey;
        if (newHotkey && previous) await props.setHotkey(previous).catch(() => {});
        throw new Error(`Couldn't save settings: ${message(err)}`, { cause: err });
      }
      const saved = { ...form, launch_at_login: initial.launch_at_login };
      setSettings(next);
      setInitial(saved);
      setSnapshot((s) => (s && newHotkey ? { ...s, hotkey: newHotkey } : s));
      props.notifyChanged();
      if (form.launch_at_login !== null && form.launch_at_login !== initial.launch_at_login) {
        try {
          await props.setLaunchAtLogin(form.launch_at_login);
        } catch (err) {
          throw new Error(`The rest is saved, but not opening at login: ${message(err)}`, {
            cause: err,
          });
        }
        setInitial(form);
      }
      if (key) {
        try {
          await props.setApiKey(form.provider, key);
        } catch (err) {
          throw new Error(`Settings saved, but the API key wasn't: ${message(err)}`, {
            cause: err,
          });
        }
        props.notifyChanged();
      }
      await reload();
      setStatus("Saved.");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    setStatus(null);
    setError(null);
    try {
      await props.deleteApiKey(form.provider);
      props.notifyChanged();
      // Not a reload: that would drop what was changed but not saved yet.
      setSnapshot(await load());
      setStatus("API key removed.");
    } catch (err) {
      setError(message(err));
    }
  }

  if (!snapshot) {
    return (
      <div className="settings">
        {error && (
          <p className="settings-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  const isOpenAI = form.provider === "openai-compatible";
  const isApple = form.provider === "apple";
  const { openAppleSettings } = props;
  return (
    <div className="settings">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {fileError && (
          <p className="settings-error" role="alert">
            settings.json has a problem, so flow can&apos;t save over it: {fileError}
          </p>
        )}

        <section className="settings-group" aria-labelledby="settings-llm">
          <h2 id="settings-llm">Language model</h2>
          <div className="settings-card">
            <div className="settings-field">
              <span id="settings-provider-label">Provider</span>
              <Select
                labelledBy="settings-provider-label"
                value={form.provider}
                options={PROVIDER_OPTIONS}
                onChange={(provider) => setForm({ ...form, provider })}
              />
            </div>
            {props.model && <ModelStatusRow {...props.model} />}
            <OverrideNote override={overrides.provider} value={overrideValue(overrides.provider)} />
            {isApple && (
              <AppleStatus
                status={apple}
                onOpenSettings={
                  openAppleSettings
                    ? () => void openAppleSettings().catch((err: unknown) => setError(message(err)))
                    : undefined
                }
              />
            )}

            {isOpenAI && (
              <>
                <label className="settings-field">
                  <span>Base URL</span>
                  <input
                    type="url"
                    value={form.base_url}
                    placeholder="http://localhost:11434/v1"
                    spellCheck={false}
                    onChange={(e) => setForm({ ...form, base_url: e.target.value })}
                  />
                </label>
                <OverrideNote
                  override={overrides.base_url}
                  value={overrideValue(overrides.base_url)}
                />
              </>
            )}

            {!isApple && (
              <>
                <label className="settings-field">
                  <span>Model</span>
                  <input
                    value={form.model}
                    placeholder={modelPlaceholder(form.provider)}
                    spellCheck={false}
                    list={isOpenAI && models.length > 0 ? "settings-models" : undefined}
                    onChange={(e) => setForm({ ...form, model: e.target.value })}
                  />
                </label>
                {isOpenAI && models.length > 0 && (
                  <datalist id="settings-models">
                    {models.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                )}
                <OverrideNote override={overrides.model} value={overrideValue(overrides.model)} />

                <label className="settings-field">
                  <span>API key</span>
                  <input
                    type="password"
                    value={apiKey}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={
                      hasStoredKey
                        ? "Saved in the keychain. Type to replace it."
                        : isOpenAI
                          ? "Not needed for Ollama or LM Studio"
                          : "sk-ant-…"
                    }
                    onChange={(e) => setApiKeyInput(e.target.value)}
                  />
                </label>
                {hasStoredKey && (
                  <p className="settings-note">
                    A key for this provider is saved in the keychain.{" "}
                    <button
                      type="button"
                      className="settings-link"
                      onClick={() => void removeKey()}
                    >
                      Remove it
                    </button>
                  </p>
                )}
                {/* Never show an overriding key's value. */}
                <OverrideNote override={overrides.api_key} />
              </>
            )}
          </div>
        </section>

        <section className="settings-group" aria-labelledby="settings-capture">
          <h2 id="settings-capture">Capture</h2>
          <div className="settings-card">
            <div className="settings-field settings-row">
              <span>Shortcut</span>
              <span className="settings-controls">
                {recording ? (
                  <span className="settings-recording" role="status">
                    Press the new shortcut… (Esc cancels)
                  </span>
                ) : (
                  <>
                    <kbd>{formatHotkey(form.hotkey)}</kbd>
                    <button type="button" onClick={startRecording}>
                      Change…
                    </button>
                    {form.hotkey !== DEFAULT_HOTKEY && (
                      <button
                        type="button"
                        className="settings-link"
                        onClick={() => setForm({ ...form, hotkey: DEFAULT_HOTKEY })}
                      >
                        Use default
                      </button>
                    )}
                  </>
                )}
              </span>
            </div>
            {snapshot.hotkey === null && (
              <p className="settings-note settings-warning">
                No capture shortcut is active: another app may be using it. Pick a different one.
              </p>
            )}
          </div>
        </section>

        {props.notifications && <NotificationSettings {...props.notifications} />}

        <DigestSettings
          value={form.digest}
          disabled={fileError !== null}
          onChange={(digest) => setForm({ ...form, digest })}
        />

        <section className="settings-group" aria-labelledby="settings-notes">
          <h2 id="settings-notes">Notes</h2>
          <div className="settings-card">
            <label className="settings-field settings-toggle">
              <span>
                Ask before deleting
                <small>When you click the trash icon on a note that isn&apos;t done</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="settings-switch"
                checked={form.confirm_delete}
                disabled={fileError !== null}
                onChange={(e) => setForm({ ...form, confirm_delete: e.target.checked })}
              />
            </label>
          </div>
        </section>

        {props.data && <DataSettings {...props.data} />}

        <section className="settings-group" aria-labelledby="settings-startup">
          <h2 id="settings-startup">Startup</h2>
          <div className="settings-card">
            <label className="settings-field settings-toggle">
              <span>
                Open flow at login
                <small>In the background: menu bar icon and shortcut only</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="settings-switch"
                checked={form.launch_at_login ?? false}
                disabled={form.launch_at_login === null || fileError !== null}
                onChange={(e) => setForm({ ...form, launch_at_login: e.target.checked })}
              />
            </label>
          </div>
        </section>

        <footer className="settings-footer">
          <span className="settings-status" role="status">
            {error ? (
              <span className="settings-error" role="alert">
                {error}
              </span>
            ) : (
              !dirty && status
            )}
          </span>
          <button
            type="submit"
            className="settings-primary"
            disabled={busy || !dirty || fileError !== null}
          >
            Save
          </button>
        </footer>
      </form>
    </div>
  );
}
