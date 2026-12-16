/** A round done/reopen checkbox with an animated tick. */
export function DoneControl({
  done,
  onToggle,
  onFocus,
}: {
  done: boolean;
  onToggle: () => void;
  onFocus: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? "Reopen" : "Mark done"}
      className="note-check"
      // A click shouldn't take focus from the list; Tab still reaches it.
      onMouseDown={(e) => e.preventDefault()}
      onFocus={onFocus}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M4.5 8.5 7 11l4.5-5.5" />
      </svg>
    </button>
  );
}
