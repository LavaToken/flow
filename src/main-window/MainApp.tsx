import { useEffect, useState } from "react";
import { captureHotkey, onSettingsChanged, openSettings } from "../settings/bridge";
import { MainWindow, type MainWindowProps } from "./MainWindow";

/**
 * The main window wired to Tauri settings: shows the capture hotkey in use
 * (it can change in settings) and opens the settings window.
 */
export function MainApp(props: Omit<MainWindowProps, "hotkey" | "openSettings">) {
  const [hotkey, setHotkey] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const refresh = () =>
      void captureHotkey().then(setHotkey, (err: unknown) => {
        console.warn("flow: could not read the capture hotkey", err);
      });
    refresh();
    return onSettingsChanged(refresh);
  }, []);
  return (
    <MainWindow
      {...props}
      openSettings={openSettings}
      {...(hotkey === undefined ? {} : { hotkey })}
    />
  );
}
