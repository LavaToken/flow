import { useCallback, useEffect, useState } from "react";
import { describeNotificationStatus, type NotificationStatus } from "../notifications/status";

export interface NotificationSettingsProps {
  status: () => Promise<NotificationStatus>;
  /** Asks for permission, then reports the status. */
  request: () => Promise<NotificationStatus>;
  /** Opens System Settings › Notifications at flow. */
  openSettings: () => Promise<void>;
  /** Shows a sample reminder now. */
  sendTest: () => Promise<void>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The Notifications row: whether reminders show as banners, with a button to
 * turn them on or fix them in System Settings, and a test. Rereads the status
 * when the window gains focus (back from System Settings); never polls.
 */
export function NotificationSettings({
  status,
  request,
  openSettings,
  sendTest,
}: NotificationSettingsProps) {
  const [current, setCurrent] = useState<NotificationStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const refresh = useCallback(
    () =>
      status().then(setCurrent, (err: unknown) => {
        setError(`Couldn't read notification settings: ${message(err)}`);
      }),
    [status],
  );

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  if (current === null && error === null) return null;
  const described = current ? describeNotificationStatus(current) : null;

  async function act(f: () => Promise<unknown>) {
    setError(null);
    try {
      await f();
    } catch (err) {
      setError(message(err));
    }
  }

  return (
    <section className="settings-group" aria-labelledby="settings-notifications">
      <h2 id="settings-notifications">Notifications</h2>
      <div className="settings-card">
        <div className="settings-field settings-row">
          <span>Reminders</span>
          <span className="settings-controls">
            {described && <span role="status">{described.label}</span>}
            {described?.action === "request" && (
              <button type="button" onClick={() => void act(() => request().then(setCurrent))}>
                Turn on
              </button>
            )}
            {described?.action === "open-settings" && (
              <button type="button" onClick={() => void act(openSettings)}>
                Open System Settings
              </button>
            )}
            {described?.canTest && (
              <button
                type="button"
                className="settings-link"
                onClick={() =>
                  void act(async () => {
                    await sendTest();
                    setSent(true);
                  })
                }
              >
                {sent ? "Sent" : "Send a test"}
              </button>
            )}
          </span>
        </div>
        {described && <p className="settings-note">{described.note}</p>}
        {error && (
          <p className="settings-note settings-warning" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
