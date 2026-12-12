import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CaptureWindow } from "./capture/CaptureWindow";
import { hideCapture, onCaptureShown } from "./capture/bridge";
import { createNotesRepository } from "./db/notes";
import { tauriDriver, warmUp } from "./db/tauriDriver";
import { MainWindow } from "./main-window/MainWindow";

const notes = createNotesRepository(tauriDriver);
const label = getCurrentWindow().label;
const isCapture = label === "capture";
document.documentElement.dataset.window = label;

if (isCapture) warmUp();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isCapture ? (
      <CaptureWindow
        save={(text) => notes.create(text)}
        hide={hideCapture}
        onShown={onCaptureShown}
      />
    ) : (
      <MainWindow />
    )}
  </React.StrictMode>,
);
