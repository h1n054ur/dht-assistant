import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/20/solid";
import { useEffect, useRef, useState } from "react";
import { m } from "@/client/paraglide/messages.js";
import { getLocale } from "@/client/paraglide/runtime.js";

export interface FacetValue {
  key: string;
  label: string;
  count: number;
  baseline: number;
  lift: number;
}

/**
 * An elastic list.
 *
 * Two channels, and the second is the point:
 *
 *   width       the value's count relative to the largest in this list
 *   emphasis    unusualness -- P(value | selection) / P(value | everything)
 *
 * Width answers "what is in this selection?". Emphasis answers "what is
 * distinctive about it?", which is the question a researcher actually has.
 * Filtering to one district can emphasise a magistrate who sat mostly there
 * rather than the magistrate with the most cases overall.
 *
 * Zero-count values are rendered at zero width rather than removed. That is
 * what makes a dead end structurally impossible: there is nothing to click,
 * because the row has no extent. Removing them instead would break the spatial
 * memory of a list the user has been reading.
 */
export function ElasticList({
  title,
  values,
  total,
  available,
  selected,
  onToggle,
  emptyNote,
  query,
  onQuery,
  placeholder,
}: {
  title: string;
  values: FacetValue[];
  total: number;
  available: number;
  selected: string[];
  onToggle: (key: string) => void;
  emptyNote?: string;
  query: string;
  onQuery: (value: string) => void;
  /** Names the list being filtered, so all three do not read alike. */
  placeholder: string;
}) {
  const number = new Intl.NumberFormat(getLocale());
  // Open when there is a query, so a filter cannot be left running behind a
  // closed box with no sign of it.
  const [searching, setSearching] = useState(Boolean(query));
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // Scroll anchoring can hide the newly pinned row after a selection.
  useEffect(() => {
    list.current?.scrollTo(0, 0);
  }, [values]);

  useEffect(() => {
    if (searching) input.current?.focus();
  }, [searching]);

  const close = () => {
    setSearching(false);
    if (query) onQuery("");
  };
  const max = Math.max(1, ...values.map((v) => v.count));
  const chosen = new Set(selected);

  return (
    <section className="flex min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 px-3 py-1.5">
        <h2 className="shrink-0 text-xs font-semibold tracking-wide text-ink uppercase">
          {title}
        </h2>

        {/* The box grows into the space between the title and the count, so
            opening it costs no vertical room and the list beneath does not
            jump. */}
        <div
          className={`flex min-w-0 items-center overflow-hidden transition-all duration-200 ${
            searching ? "flex-1 opacity-100" : "w-0 flex-none opacity-0"
          }`}
        >
          <input
            ref={input}
            type="text"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") close();
            }}
            placeholder={placeholder}
            aria-label={placeholder}
            tabIndex={searching ? 0 : -1}
            className="w-full min-w-0 border-b border-border bg-transparent px-1 py-0.5 text-xs text-ink outline-none placeholder:text-ink-muted focus:border-accent"
          />
        </div>

        <button
          type="button"
          onClick={() => (searching ? close() : setSearching(true))}
          aria-label={searching ? m.facet_filter_close() : placeholder}
          aria-expanded={searching}
          className="ms-auto shrink-0 rounded p-0.5 text-ink-muted hover:bg-surface-raised hover:text-ink"
        >
          {searching ? (
            <XMarkIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <MagnifyingGlassIcon aria-hidden="true" className="size-3.5" />
          )}
        </button>

        <span className="shrink-0 font-mono text-xs text-ink tabular-nums" aria-live="polite">
          {number.format(total)}
        </span>
      </header>

      {available > values.length ? (
        <p className="shrink-0 px-3 pb-1 text-[11px] text-ink">
          {m.facet_limited({ shown: number.format(values.length), available: number.format(available) })}
        </p>
      ) : emptyNote ? (
        <p className="px-3 pb-1 text-[11px] text-ink-muted">{emptyNote}</p>
      ) : null}

      {query && values.length === 0 ? (
        <p className="px-3 pb-2 text-[11px] text-ink-muted">{m.facet_no_match()}</p>
      ) : null}

      {/* Fade the bottom edge to signal that the list continues. */}
      <ul
        ref={list}
        className="min-h-0 flex-1 snap-y snap-proximity overflow-y-auto"
        style={{
          maskImage:
            "linear-gradient(to bottom, black calc(100% - 14px), transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, black calc(100% - 14px), transparent 100%)",
        }}
      >
        {values.map((value) => {
          const width = (value.count / max) * 100;
          const isChosen = chosen.has(value.key);
          // Lift is unbounded above, so it is compressed logarithmically and
          // clamped: without that, one extreme value would flatten every other
          // difference to invisibility.
          const emphasis = Math.max(
            0,
            Math.min(1, Math.log2(Math.max(value.lift, 0.01)) / 4 + 0.5),
          );
          return (
            <li key={value.key} className="snap-start">
              <button
                type="button"
                onClick={() => onToggle(value.key)}
                aria-pressed={isChosen}
                title={
                  value.lift > 1.5
                    ? `${value.label} — ${value.lift.toFixed(1)}× ${m.panel_distinctive()}`
                    : value.label
                }
                className={`relative flex w-full items-baseline gap-2 px-3 py-1 text-start text-xs transition-colors hover:bg-surface-raised ${
                  isChosen ? "bg-accent-soft" : ""
                }`}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0.5 start-0 rounded-e-sm bg-accent"
                  style={{ width: `${width}%`, opacity: 0.12 + emphasis * 0.5 }}
                />
                <span
                  className={`relative flex-1 truncate ${
                    isChosen ? "font-semibold text-ink" : "text-ink"
                  }`}
                >
                  {value.label}
                </span>
                <span className="relative font-mono text-[10px] text-ink-muted tabular-nums">
                  {number.format(value.count)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
