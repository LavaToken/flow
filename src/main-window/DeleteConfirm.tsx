import { useEffect, useRef, useState } from "react";

export interface DeleteConfirmProps {
  /** The note's title. */
  label: string;
  /** It has a thread with something in it, which is deleted too. */
  hasThread: boolean;
  /** Deleting it stops the repeat. */
  repeats: boolean;
  onCancel: () => void;
  /** `dontAskAgain`: the box was ticked. */
  onDelete: (dontAskAgain: boolean) => void;
}

/**
 * "Are you sure?" before an open note is deleted from its row. Cancel has the
 * focus, so a stray Enter or Space deletes nothing. The window handles Escape.
 */
export function DeleteConfirm({
  label,
  hasThread,
  repeats,
  onCancel,
  onDelete,
}: DeleteConfirmProps) {
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  return (
    <div
      className="delete-confirm-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="delete-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-confirm-title"
        aria-describedby="delete-confirm-text"
      >
        <h2 id="delete-confirm-title">Delete this note?</h2>
        <p id="delete-confirm-text">
          Are you sure? “{label}” will be permanently deleted
          {hasThread ? ", along with its thread" : ""}. It won&apos;t go to the Archive.
          {repeats ? " It will also stop repeating." : ""}
        </p>
        <label className="delete-confirm-skip">
          <input
            type="checkbox"
            checked={dontAskAgain}
            onChange={(e) => setDontAskAgain(e.target.checked)}
          />
          Don&apos;t remind me again
        </label>
        <div className="delete-confirm-buttons">
          <button ref={cancelRef} type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="is-danger" onClick={() => onDelete(dontAskAgain)}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
