import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** A quieter second line, e.g. what the option covers. */
  detail?: string;
}

export interface SelectProps<T extends string> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  /** Id of the element that names this control. */
  labelledBy: string;
}

/**
 * A themed dropdown in place of the native popup: a pill button that opens a
 * floating menu. Keyboard: ↑/↓, Home/End, Enter or Space to pick, Escape or Tab to
 * close. Follows the ARIA combobox-with-listbox pattern.
 */
export function Select<T extends string>({ value, options, onChange, labelledBy }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const selected = options[selectedIndex];

  function show() {
    setActive(selectedIndex);
    setOpen(true);
  }

  function pick(index: number) {
    const option = options[index];
    setOpen(false);
    button.current?.focus();
    if (option && option.value !== value) onChange(option.value);
  }

  // A click anywhere else closes the menu.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function onKeyDown(event: ReactKeyboardEvent) {
    const last = options.length - 1;
    const keys: Record<string, () => void> = open
      ? {
          ArrowDown: () => setActive((i) => Math.min(last, i + 1)),
          ArrowUp: () => setActive((i) => Math.max(0, i - 1)),
          Home: () => setActive(0),
          End: () => setActive(last),
          Enter: () => pick(active),
          " ": () => pick(active),
          Escape: () => setOpen(false),
        }
      : { ArrowDown: show, ArrowUp: show, Enter: show, " ": show };
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    const action = keys[event.key];
    if (!action) return;
    // Keep Escape from also closing the settings view.
    event.preventDefault();
    event.stopPropagation();
    action();
  }

  const optionId = (i: number) => `${listId}-${i}`;
  return (
    <div className={`select${open ? " is-open" : ""}`} ref={root}>
      <button
        ref={button}
        type="button"
        className="select-button"
        role="combobox"
        aria-labelledby={labelledBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? optionId(active) : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <span className="select-value">{selected?.label}</span>
        <svg className="select-chevron" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" />
        </svg>
      </button>
      {open && (
        <ul className="select-menu" id={listId} role="listbox" aria-labelledby={labelledBy}>
          {options.map((option, i) => (
            <li
              key={option.value}
              id={optionId(i)}
              role="option"
              aria-selected={option.value === value}
              className={`select-option${i === active ? " is-active" : ""}`}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(i)}
            >
              <svg className="select-check" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M2.5 6.5 5 9l4.5-6" />
              </svg>
              <span className="select-text">
                <span className="select-label">{option.label}</span>
                {option.detail && <span className="select-detail">{option.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
