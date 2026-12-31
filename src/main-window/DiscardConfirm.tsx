import { useEffect, useRef } from "react";

export interface DiscardConfirmProps {
  /** Back to settings, with the changes still there to save. */
  onBack: () => void;
  onDiscard: () => void;
}

/**
 * Asked when settings close with unsaved changes. Back has the focus, so a stray
 * Enter or Space loses nothing. The window handles Escape (the same as Back).
 */
export function DiscardConfirm({ onBack, onDiscard }: DiscardConfirmProps) {
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    backRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  return (
    <div
      className="delete-confirm-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onBack();
      }}
    >
      <div
        className="delete-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="discard-confirm-title"
        aria-describedby="discard-confirm-text"
      >
        <h2 id="discard-confirm-title">Discard your changes?</h2>
        <p id="discard-confirm-text">
          You changed your settings but haven&apos;t saved them. Go back to save them.
        </p>
        <div className="delete-confirm-buttons">
          <button ref={backRef} type="button" onClick={onBack}>
            Back
          </button>
          <button type="button" className="is-danger" onClick={onDiscard}>
            Discard
          </button>
        </div>
      </div>
    </div>
  );
}
