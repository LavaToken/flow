import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { captureHotkey, onSettingsChanged, onSettingsRequested } from "../settings/bridge";
import { MainWindow, type MainWindowProps } from "./MainWindow";

// Loaded on first open: the form pulls in the LLM config code.
const SettingsApp = lazy(() => import("../settings/app"));

/**
 * The main window wired to Tauri settings: shows the capture hotkey in use
 * (it can change in settings) and the settings view (gear, Cmd/Ctrl+, or the tray).
 */
export function MainApp(
  props: Omit<MainWindowProps, "hotkey" | "renderSettings" | "onSettingsRequested">,
) {
  const [hotkey, setHotkey] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const refresh = () =>
      void captureHotkey().then(setHotkey, (err: unknown) => {
        console.warn("flow: could not read the capture hotkey", err);
      });
    refresh();
    return onSettingsChanged(refresh);
  }, []);
  const renderSettings = useCallback(
    () => (
      <Suspense fallback={null}>
        <SettingsApp />
      </Suspense>
    ),
    [],
  );
  return (
    <MainWindow
      {...props}
      renderSettings={renderSettings}
      onSettingsRequested={onSettingsRequested}
      {...(hotkey === undefined ? {} : { hotkey })}
    />
  );
}
