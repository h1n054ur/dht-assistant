import { XMarkIcon } from "@heroicons/react/20/solid";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/client/lib/api";
import { Spinner } from "@/client/components/ui/spinner";
import { m } from "@/client/paraglide/messages.js";
import { getLocale } from "@/client/paraglide/runtime.js";

export interface RecordFilters {
  /** A year, month or date -- see resolveBound in shared/search. */
  from: string;
  to: string;
  district: string[];
  magistrate: string[];
  convict: string[];
}

const PAGE = 50;

/**
 * The records behind a number.
 *
 * Use the panel's filters so the rows match the displayed total.
 *
 * Show each row's source reference so readers can cite the original record.
 */
export function RecordDrawer({
  filters,
  onClose,
}: {
  filters: RecordFilters;
  onClose: () => void;
}) {
  const number = new Intl.NumberFormat(getLocale());

  const query = (offset: number) => ({
    ...filters,
    limit: String(PAGE),
    offset: String(offset),
  });

  const records = useInfiniteQuery({
    queryKey: ["atlas", "records", filters],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const response = await api.atlas.records.$get({ query: query(pageParam) });
      if (!response.ok) throw new Error("records failed");
      return response.json();
    },
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.records.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });

  const rows = records.data?.pages.flatMap((p) => p.records) ?? [];
  const total = records.data?.pages[0]?.total ?? 0;

  return (
    <aside className="flex w-[26rem] shrink-0 flex-col border-s border-border bg-surface">
      <header className="flex shrink-0 items-center justify-between border-b border-border px-3 py-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-xs font-semibold tracking-wide text-ink uppercase">
            {m.records_title()}
          </h2>
          <span className="font-mono text-[10px] text-ink-muted tabular-nums">
            {number.format(rows.length)} {m.records_showing()} {number.format(total)}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={m.records_close()}
          className="rounded p-0.5 text-ink-muted hover:bg-surface-raised hover:text-ink"
        >
          <XMarkIcon aria-hidden="true" className="size-4" />
        </button>
      </header>

      {records.isError ? (
        <p className="p-3 text-xs text-danger">{m.atlas_failed()}</p>
      ) : records.isPending ? (
        <Spinner size="small" label={m.atlas_loading()} />
      ) : rows.length === 0 ? (
        <p className="p-3 text-xs text-ink-muted">{m.records_none()}</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
          {rows.map((r) => (
            <li key={r.sourceId} className="px-3 py-2 text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium text-ink">
                  {r.convictName ?? r.convictId ?? "—"}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ink-muted tabular-nums">
                  {r.occurredOn ?? (r.year !== null ? String(r.year) : "—")}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-ink-muted">
                {r.place || r.district ? <span>{r.place ?? r.district}</span> : null}
                {r.magistrates.length ? <span>{r.magistrates.join(", ")}</span> : null}
                {r.bench ? <span>{r.bench}</span> : null}
              </div>
              {r.sourceRef ? (
                <div className="mt-0.5 truncate font-mono text-[10px] text-ink-muted">
                  {m.records_source()}: {r.sourceRef}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {records.hasNextPage ? (
        <button
          type="button"
          onClick={() => void records.fetchNextPage()}
          disabled={records.isFetchingNextPage}
          className="shrink-0 border-t border-border px-3 py-2 text-xs font-medium text-accent hover:bg-surface-raised disabled:opacity-50"
        >
          {records.isFetchingNextPage ? m.atlas_loading() : m.records_more()}
        </button>
      ) : null}
    </aside>
  );
}
