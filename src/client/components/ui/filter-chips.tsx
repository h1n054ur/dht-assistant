import { XMarkIcon } from "@heroicons/react/20/solid";
import { m } from "@/client/paraglide/messages.js";

/**
 * What is currently narrowing the view, and how to undo any of it.
 *
 * Filters that compound are only usable if you can see what you have applied.
 * Without this the counts change and the reason is somewhere off screen, which
 * is how a faceted browser becomes confusing rather than powerful.
 */
export interface ActiveFilter {
  /** Unique per chip, since a facet can hold several values. */
  key: string;
  facet: string;
  /** The raw value, which is what gets toggled off. */
  value: string;
  /** The facet's name, e.g. "Districts". */
  label: string;
  /** The human-readable value, e.g. "Oatlands" rather than "oatlands". */
  display: string;
  missing?: boolean;
}

export function FilterChips({
  filters,
  onRemove,
  onClear,
}: {
  filters: ActiveFilter[];
  onRemove: (filter: ActiveFilter) => void;
  onClear: () => void;
}) {
  /**
   * Always occupies its row, even when empty.
   *
   * Returning null when nothing was selected meant the bar appeared the moment
   * a first value was chosen, pushing the whole panel down thirty pixels --
   * so clicking the same place twice hit a different row, and sometimes a
   * different list entirely. Reserving the space is what keeps a click landing
   * where the user aimed it.
   */
  if (filters.length === 0) {
    return <div className="h-5" aria-hidden="true" />;
  }

  return (
    <div className="flex max-h-36 min-h-5 flex-wrap items-center gap-1.5 overflow-y-auto">
      <span className="text-xs font-medium text-ink-muted">
        {m.filters_active()}
      </span>
      {filters.map((filter) => (
        <span
          key={filter.key}
          className={`inline-flex max-w-full items-center gap-1 border border-border bg-surface ps-2 pe-1 text-xs ${filter.missing ? "rounded-md py-1" : "rounded-full py-0.5"}`}
        >
          {filter.missing ? (
            <span className="min-w-0">
              <span className="block font-semibold text-ink">{filter.label}</span>
              <code className="break-all text-ink-muted">{filter.value}</code>
            </span>
          ) : (
            <>
              <span className="text-ink-muted">{filter.label}</span>
              <span className="max-w-40 truncate text-ink">{filter.display}</span>
            </>
          )}
          <button
            type="button"
            onClick={() => onRemove(filter)}
            className="rounded-full p-0.5 text-ink-muted hover:bg-surface-raised hover:text-ink"
          >
            <span className="sr-only">
              {m.filter_remove()}: {filter.display}
            </span>
            <XMarkIcon aria-hidden="true" className="size-3" />
          </button>
        </span>
      ))}
      {filters.length > 1 ? (
        <button
          type="button"
          onClick={onClear}
          className="text-xs text-accent hover:underline"
        >
          {m.filters_clear()}
        </button>
      ) : null}
    </div>
  );
}
