import type { DigestSettings as Digest } from "../notifications/digest";

export interface DigestSettingsProps {
  value: Digest;
  /** Saves at once (like launch at login). */
  onChange: (next: Digest) => void;
  disabled?: boolean;
}

/** The daily digest: on or off, and when. */
export function DigestSettings({ value, onChange, disabled = false }: DigestSettingsProps) {
  return (
    <section className="settings-group" aria-labelledby="settings-digest">
      <h2 id="settings-digest">Daily digest</h2>
      <div className="settings-card">
        <label className="settings-field settings-toggle">
          <span>
            Morning summary
            <small>One notification with what&apos;s overdue and due today, if anything is</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="settings-switch"
            checked={value.enabled}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
          />
        </label>
        {value.enabled && (
          <label className="settings-field settings-row">
            <span>Time</span>
            <input
              type="time"
              aria-label="Digest time"
              value={value.time}
              disabled={disabled}
              onChange={(e) => {
                if (/^\d{2}:\d{2}$/.test(e.target.value))
                  onChange({ ...value, time: e.target.value });
              }}
            />
          </label>
        )}
      </div>
    </section>
  );
}
