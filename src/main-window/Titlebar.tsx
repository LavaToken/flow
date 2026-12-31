export interface TitlebarProps {
  /** A page or prompt is open over the list: the tools wait until it closes. */
  inert: boolean;
  onArchive: () => void;
  onSettings?: () => void;
  onCropOut?: () => void;
}

/**
 * The strip along the top of the window. On macOS it is the window's own title
 * bar (`titleBarStyle: Overlay` in tauri.conf.json), on the row of the traffic
 * lights; elsewhere it sits under the native one. Drag it to move the window.
 * Tools on the right: archive, settings, crop-out.
 */
export function Titlebar({ inert, onArchive, onSettings, onCropOut }: TitlebarProps) {
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-tools" inert={inert}>
        <button
          type="button"
          className="titlebar-tool"
          aria-label="Archive"
          title="Archive"
          onClick={onArchive}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <rect x="2" y="3" width="12" height="3.2" rx="1" />
            <path d="M3.2 6.2v6.3a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V6.2M6.5 9h3" />
          </svg>
        </button>
        {onSettings && (
          <button
            type="button"
            className="titlebar-tool"
            aria-label="Settings"
            title="Settings"
            onClick={onSettings}
          >
            ⚙
          </button>
        )}
        {onCropOut && (
          <button
            type="button"
            className="titlebar-tool"
            aria-label="Mini window"
            title="Mini window: your next notes, always on top"
            onClick={onCropOut}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <rect x="1.75" y="3" width="12.5" height="10" rx="2" />
              <rect className="is-filled" x="8.25" y="5" width="4.25" height="3.25" rx="0.8" />
            </svg>
          </button>
        )}
      </div>
    </header>
  );
}
