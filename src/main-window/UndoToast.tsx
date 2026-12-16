export interface UndoToastProps {
  /** What happened, e.g. "Done: “Lab report”". */
  label: string;
  onUndo: () => void;
}

/** A small pill at the bottom for the last action, with Undo (also ⌘Z). */
export function UndoToast({ label, onUndo }: UndoToastProps) {
  return (
    <div className="undo-toast" role="status">
      <span className="undo-toast-label">{label}</span>
      <button type="button" onClick={onUndo}>
        Undo
      </button>
    </div>
  );
}
