import { useEffect, useState } from "react";
import type { ModelStatus } from "../enrichment/status";

export interface ModelStatusRowProps {
  /** Calls back with each status the enrichment sends; returns an unsubscribe function. */
  subscribe: (callback: (status: ModelStatus) => void) => () => void;
  /** Asks enrichment to look for the model again and send its status. */
  check: () => void;
}

/** Whether the saved model is answering, with a way to look again (an Ollama started since). */
export function ModelStatusRow({ subscribe, check }: ModelStatusRowProps) {
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const stop = subscribe((next) => {
      setStatus(next);
      setChecking(false);
    });
    check();
    return stop;
  }, [subscribe, check]);
  if (!status) return null;
  const label = { ready: "Connected", none: "No model connected", down: "Not answering" };
  return (
    <>
      <div className="settings-field settings-row">
        <span>Status</span>
        <span className="settings-controls">
          <span role="status">{label[status.state]}</span>
          {status.state !== "ready" && (
            <button
              type="button"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                check();
              }}
            >
              {checking ? "Checking…" : "Check again"}
            </button>
          )}
        </span>
      </div>
      {status.state === "none" && status.problem && (
        <p className="settings-note">
          {status.problem} Dates and reminders work without a model; notes just stay unsorted.
        </p>
      )}
    </>
  );
}
