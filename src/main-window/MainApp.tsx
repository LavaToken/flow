import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { onOpenNoteRequested } from "../notifications/bridge";
import {
  captureHotkey,
  loadLlmEnv,
  notifySettingsChanged,
  onSettingsChanged,
  onSettingsRequested,
  saveSettings,
} from "../settings/bridge";
import { confirmDeleteSetting, withConfirmDelete } from "../settings/confirmDelete";
import { useHealth } from "./useHealth";
import { MainWindow, type MainWindowProps } from "./MainWindow";

// Loaded on first open: the form pulls in the LLM config code.
const SettingsApp = lazy(() => import("../settings/app"));

/** settings.json as it is now (the parser loads lazily, like the LLM code). */
async function readSettings() {
  const [{ parseSettings }, { settings }] = await Promise.all([
    import("../enrichment/settings"),
    loadLlmEnv(),
  ]);
  return settings === null ? {} : parseSettings(settings);
}

/**
 * The main window wired to Tauri settings: shows the capture hotkey in use
 * (it can change in settings), the settings view (gear, Cmd/Ctrl+, or the tray),
 * opens the note whose reminder banner was clicked, and remembers "Don't remind
 * me again" for deletes in settings.json.
 */
export function MainApp(
  props: Omit<
    MainWindowProps,
    | "hotkey"
    | "confirmDelete"
    | "stopConfirmingDelete"
    | "renderSettings"
    | "onSettingsRequested"
    | "onOpenNoteRequested"
    | "modelStatus"
    | "remindersOff"
    | "turnOnReminders"
  >,
) {
  const [hotkey, setHotkey] = useState<string | null | undefined>(undefined);
  // Asks until settings.json says otherwise, also when it can't be read.
  const [confirmDelete, setConfirmDelete] = useState(true);
  useEffect(() => {
    const refresh = () => {
      void captureHotkey().then(setHotkey, (err: unknown) => {
        console.warn("flow: could not read the capture hotkey", err);
      });
      void readSettings().then(
        (settings) => setConfirmDelete(confirmDeleteSetting(settings)),
        (err: unknown) => {
          console.warn("flow: could not read whether to ask before deleting", err);
        },
      );
    };
    refresh();
    return onSettingsChanged(refresh);
  }, []);
  const stopConfirmingDelete = useCallback(async () => {
    const [settings, { serializeSettings }] = await Promise.all([
      readSettings(),
      import("../enrichment/settings"),
    ]);
    await saveSettings(serializeSettings(withConfirmDelete(settings, false)));
    setConfirmDelete(false);
    notifySettingsChanged();
  }, []);
  const health = useHealth();
  const renderSettings = useCallback(
    (onDirtyChange: (dirty: boolean) => void) => (
      <Suspense fallback={null}>
        <SettingsApp onDirtyChange={onDirtyChange} />
      </Suspense>
    ),
    [],
  );
  return (
    <MainWindow
      {...props}
      {...health}
      confirmDelete={confirmDelete}
      stopConfirmingDelete={stopConfirmingDelete}
      renderSettings={renderSettings}
      onSettingsRequested={onSettingsRequested}
      onOpenNoteRequested={onOpenNoteRequested}
      {...(hotkey === undefined ? {} : { hotkey })}
    />
  );
}
