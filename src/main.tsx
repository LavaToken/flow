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

// Enrichment runs in the capture window: it lives as long as the app, while the
// main window can be closed. Loaded lazily so the LLM code doesn't slow the window down.
const enrichment = isCapture
  ? Promise.all([import("./enrichment/start"), import("./enrichment/bridge")])
      .then(([{ startEnrichment }, { loadLlmEnv }]) => startEnrichment({ notes, loadLlmEnv }))
      .catch((err: unknown) => {
        console.error("flow enrichment: failed to start", err);
        return null;
      })
  : Promise.resolve(null);

async function saveNote(text: string) {
  const note = await notes.create(text);
  void enrichment.then((queue) => queue?.enqueue(note.id));
  return note;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isCapture ? (
      <CaptureWindow save={saveNote} hide={hideCapture} onShown={onCaptureShown} />
    ) : (
      <MainWindow />
    )}
  </React.StrictMode>,
);
