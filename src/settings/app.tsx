import { appleAvailability, openAppleIntelligenceSettings } from "../enrichment/bridge";
import { detectOllama, pickOllamaModel } from "../enrichment/ollama";
import {
  captureHotkey,
  deleteApiKey,
  launchAtLogin,
  loadLlmEnv,
  notifySettingsChanged,
  saveSettings,
  setApiKey,
  setCaptureHotkey,
  setLaunchAtLogin,
  suspendCaptureHotkey,
} from "./bridge";
import {
  notificationStatus,
  openNotificationSettings,
  requestNotifications,
} from "../notifications/bridge";
import { notifyNoteSaved, notifyNotesChanged } from "../capture/bridge";
import { createDataActions } from "../data/actions";
import { backupInfo, openBackups, revealPath, saveExport, writeBackup } from "../data/bridge";
import { createNotesRepository } from "../db/notes";
import { createThreadsRepository } from "../db/threads";
import { tauriDriver } from "../db/tauriDriver";
import { onModelStatus, requestModelCheck } from "../enrichment/statusBridge";
import { SettingsView, type SettingsSnapshot } from "./SettingsView";

const notifications = {
  status: notificationStatus,
  request: requestNotifications,
  openSettings: openNotificationSettings,
};

const model = { subscribe: onModelStatus, check: requestModelCheck };

const notes = createNotesRepository(tauriDriver);
const threads = createThreadsRepository(tauriDriver);
const actions = createDataActions({
  listNotes: () => notes.list(),
  importNotes: (incoming) => notes.importNotes(incoming),
  listThreads: () => threads.list(),
  importThreads: (incoming) => threads.importThreads(incoming),
  writeBackup,
  saveExport,
  onImported: (added) => {
    notifyNotesChanged();
    // Notes saved before they were sorted get sorted now (in the capture window).
    for (const note of added) if (note.enrichment_status !== "done") notifyNoteSaved(note.id);
  },
});
const data = {
  exportNotes: actions.exportNotes,
  backupNow: actions.backupNow,
  importText: actions.importText,
  backupInfo,
  openBackups,
  reveal: revealPath,
};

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

/** The settings form wired to Tauri, shown inside the main window. */
export default function SettingsApp({
  onDirtyChange,
}: {
  onDirtyChange: (dirty: boolean) => void;
}) {
  return (
    <SettingsView
      load={load}
      saveSettings={saveSettings}
      setApiKey={setApiKey}
      deleteApiKey={deleteApiKey}
      setHotkey={setCaptureHotkey}
      suspendHotkey={suspendCaptureHotkey}
      setLaunchAtLogin={setLaunchAtLogin}
      notifyChanged={notifySettingsChanged}
      listModels={listModels}
      appleAvailability={appleAvailability}
      openAppleSettings={openAppleIntelligenceSettings}
      notifications={notifications}
      data={data}
      model={model}
      onDirtyChange={onDirtyChange}
    />
  );
}
