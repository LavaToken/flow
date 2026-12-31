import { isComposing } from "../domain/keys";
import { forwardRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { QUICK_FILTERS, type QuickFilter } from "./filters";

export interface SearchBarProps {
  query: string;
  filter: QuickFilter | null;
  /** Open notes each filter would show; a chip with none is dimmed. */
  counts: Record<QuickFilter, number>;
  onQuery: (query: string) => void;
  onFilter: (filter: QuickFilter | null) => void;
  /** Enter or ↓ in the field: move to the first result. */
  onEnterList: () => void;
}

/**
 * Search field (⌘F) and quick filter chips above the list. Escape clears the
 * field, then leaves it. A second click on the active chip turns it off.
 */
export const SearchBar = forwardRef<HTMLInputElement, SearchBarProps>(function SearchBar(
  { query, filter, counts, onQuery, onFilter, onEnterList },
  ref,
) {
  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (isComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (query !== "") onQuery("");
      else event.currentTarget.blur();
    } else if (event.key === "Enter" || event.key === "ArrowDown") {
      event.preventDefault();
      event.currentTarget.blur();
      onEnterList();
    }
  }
  return (
    <div className="notes-search">
      <label className="notes-search-field">
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.4 10.4 13.5 13.5" />
        </svg>
        <input
          ref={ref}
          type="search"
          aria-label="Search notes"
          placeholder="Search"
          value={query}
          spellCheck={false}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
      <div className="notes-filters" role="group" aria-label="Quick filters">
        {QUICK_FILTERS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className={`notes-filter${counts[key] === 0 ? " is-empty" : ""}`}
            aria-pressed={filter === key}
            onClick={() => onFilter(filter === key ? null : key)}
          >
            {label}
            {counts[key] > 0 && <span className="notes-filter-count">{counts[key]}</span>}
          </button>
        ))}
      </div>
    </div>
  );
});
