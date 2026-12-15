import { detectOllama, pickOllamaModel } from "../enrichment/ollama";
import {
  captureHotkey,
  deleteApiKey,
  launchAtLogin,
  loadLlmEnv,
  notifySettingsChanged,
  onSettingsShown,
  saveSettings,
  setApiKey,
  setCaptureHotkey,
  setLaunchAtLogin,
  suspendCaptureHotkey,
} from "./bridge";
import { SettingsWindow, type SettingsSnapshot } from "./SettingsWindow";

async function load(): Promise<SettingsSnapshot> {
  const [llmEnv, hotkey, login] = await Promise.all([
    loadLlmEnv(),
    captureHotkey(),
    launchAtLogin().catch((err: unknown) => {
      console.warn("flow: could not read launch at login", err);
      return null;
    }),
  ]);
  return { llmEnv, hotkey, launchAtLogin: login };
}

/** Local Ollama chat models, preferred one first; empty when Ollama isn't running. */
async function listModels(): Promise<string[]> {
  const found = await detectOllama();
  if (!found) return [];
  const preferred = pickOllamaModel(found.models);
  const chat = found.models.filter((m) => !/embed/i.test(m));
  return preferred ? [preferred, ...chat.filter((m) => m !== preferred)] : chat;
}

/** The settings window wired to Tauri. */
export default function SettingsApp() {
  return (
    <SettingsWindow
      load={load}
      saveSettings={saveSettings}
      setApiKey={setApiKey}
      deleteApiKey={deleteApiKey}
      setHotkey={setCaptureHotkey}
      suspendHotkey={suspendCaptureHotkey}
      setLaunchAtLogin={setLaunchAtLogin}
      notifyChanged={notifySettingsChanged}
      onShown={onSettingsShown}
      listModels={listModels}
    />
  );
}
