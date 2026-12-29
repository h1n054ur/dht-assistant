import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, ChevronUpIcon } from "@heroicons/react/20/solid";
import { MagnifyingGlassIcon } from "@heroicons/react/20/solid";
import { useState } from "react";
import { z } from "zod";
import { api } from "@/client/lib/api";
import { m } from "@/client/paraglide/messages.js";

/**
 * The index.
 *
 * The map answers "where and when"; the panel answers "what is in this
 * selection". Neither answers the questions a historian asks before they know
 * whose name to type -- who heard the most cases, who sat across the most
 * districts, who served longest. Those are orderings over the whole corpus,
 * and an ordering is what a map cannot show.
 *
 * Every row is a link to that entity's page, so this is a way in rather than a
 * destination. Parsimony is about views competing for attention on one screen;
 * this is a separate route, entered deliberately.
 */

const KINDS = ["magistrate", "convict", "district", "place"] as const;
type Kind = (typeof KINDS)[number];

const SORTS = [
  "events", "convicts", "places", "name", "earliest", "latest", "span",
] as const;

const search = z.object({
  kind: z.enum(KINDS).default("magistrate"),
  sort: z.enum(SORTS).default("events"),
  q: z.string().optional(),
  page: z.coerce.number().int().min(0).default(0),
});

export const Route = createFileRoute("/browse")({
  // URL as state, like every other view: a colleague opening this link sees
  // the same ordering on the same page of the same kind.
  validateSearch: search,
  component: Browse,
});

const number = new Intl.NumberFormat();
const PAGE = 50;

function Browse() {
  const { kind, sort, q, page } = Route.useSearch();
  const navigate = useNavigate({ from: "/browse" });
  const [typed, setTyped] = useState(q ?? "");

  const set = (next: Partial<z.infer<typeof search>>) =>
    void navigate({ search: (prev) => ({ ...prev, page: 0, ...next }) });

  const rows = useQuery({
    queryKey: ["browse", kind, sort, q ?? "", page],
    queryFn: async () => {
      const response = await api.browse.$get({
        query: {
          kind, sort, page: String(page), limit: String(PAGE),
          ...(q ? { q } : {}),
        },
      });
      if (!response.ok) throw new Error("browse failed");
      return response.json();
    },
    // The table must not blank between pages: a list that disappears while the
    // next one loads loses the reader's place in it.
    placeholderData: keepPreviousData,
  });

  const data = rows.data;
  const total = data?.total ?? 0;
  const lastPage = Math.max(0, Math.ceil(total / PAGE) - 1);

  /** Which count columns mean anything for this kind. */
  const columns = columnsFor(kind);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <header>
        <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink">
          {m.browse_heading()}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">{m.browse_intro()}</p>
      </header>

      {/* Tabs, not a dropdown: the four counts are worth seeing at once. */}
      <div className="mt-5 border-b border-border">
        <nav aria-label={m.browse_kinds()} className="-mb-px flex gap-6 overflow-x-auto">
          {KINDS.map((option) => (
            <button
              key={option}
              type="button"
              aria-current={option === kind ? "page" : undefined}
              onClick={() => set({ kind: option, sort: "events" })}
              className={`whitespace-nowrap border-b-2 px-1 py-3 text-sm font-medium ${
                option === kind
                  ? "border-accent text-accent"
                  : "border-transparent text-ink-muted hover:border-border hover:text-ink"
              }`}
            >
              {kindLabel(option)}
            </button>
          ))}
        </nav>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="relative">
          <MagnifyingGlassIcon
            aria-hidden="true"
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted"
          />
          <input
            type="search"
            value={typed}
            placeholder={m.browse_filter()}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") set({ q: typed.trim() || undefined });
            }}
            className="w-64 rounded-md border border-border bg-surface-raised py-1.5 ps-9 pe-3 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
        </div>

        <p className="text-sm text-ink-muted">
          {rows.isError
            ? m.browse_failed()
            : m.browse_total({ total: number.format(total) })}
        </p>

        {/* Include people without recorded cases in the totals. */}
        {data && data.silent > 0 ? (
          <p className="text-sm text-ink-muted">
            {m.browse_silent({ silent: number.format(data.silent) })}
          </p>
        ) : null}
      </div>

      <div className="mt-4 overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="min-w-full divide-y divide-border">
          <thead>
            <tr>
              <Header label={m.browse_name()} sortKey="name" active={sort} onSort={set} />
              {columns.map((column) => (
                <Header
                  key={column.key}
                  label={column.label()}
                  sortKey={column.key}
                  active={sort}
                  onSort={set}
                  numeric
                />
              ))}
              <Header label={m.mark_years()} sortKey="earliest" active={sort} onSort={set} numeric />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data?.rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 2} className="px-4 py-8 text-center text-sm text-ink-muted">
                  {m.browse_nothing()}
                </td>
              </tr>
            ) : (
              data?.rows.map((row) => (
                <tr key={row.id} className="hover:bg-accent/5">
                  <td className="max-w-xs py-2.5 ps-4 pe-3">
                    <Link
                      to="/entity/$kind/$id"
                      params={{ kind, id: row.id }}
                      className="block truncate text-sm font-medium text-ink hover:text-accent hover:underline"
                    >
                      {row.name}
                    </Link>
                    {row.detail ? (
                      <span className="block truncate text-xs text-ink-muted">{row.detail}</span>
                    ) : null}
                  </td>
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className="px-3 py-2.5 text-end font-mono text-sm tabular-nums text-ink-muted"
                    >
                      {number.format(column.value(row))}
                    </td>
                  ))}
                  <td className="px-3 py-2.5 pe-4 text-end font-mono text-sm tabular-nums text-ink-muted">
                    {row.yearFrom === null
                      ? "—"
                      : row.yearFrom === row.yearTo
                        ? row.yearFrom
                        : `${row.yearFrom}–${row.yearTo}`}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <nav className="mt-4 flex items-center justify-between" aria-label={m.browse_pages()}>
        <button
          type="button"
          disabled={page === 0}
          onClick={() => void navigate({ search: (prev) => ({ ...prev, page: page - 1 }) })}
          className="rounded-md border border-border px-3 py-1.5 text-sm text-ink disabled:opacity-40 hover:enabled:bg-accent/10"
        >
          {m.browse_previous()}
        </button>
        <span className="font-mono text-xs tabular-nums text-ink-muted">
          {m.browse_page({ page: page + 1, of: lastPage + 1 })}
        </span>
        <button
          type="button"
          disabled={page >= lastPage}
          onClick={() => void navigate({ search: (prev) => ({ ...prev, page: page + 1 }) })}
          className="rounded-md border border-border px-3 py-1.5 text-sm text-ink disabled:opacity-40 hover:enabled:bg-accent/10"
        >
          {m.browse_next()}
        </button>
      </nav>
    </div>
  );
}

/** A sortable heading. The arrow shows on the active column, on hover otherwise. */
function Header({
  label,
  sortKey,
  active,
  onSort,
  numeric,
}: {
  label: string;
  sortKey: (typeof SORTS)[number];
  active: string;
  onSort: (next: { sort: (typeof SORTS)[number] }) => void;
  numeric?: boolean;
}) {
  const on = active === sortKey;
  return (
    <th
      scope="col"
      className={`py-3 text-sm font-semibold text-ink ${
        numeric ? "px-3 text-end" : "ps-4 pe-3 text-start"
      }`}
    >
      <button
        type="button"
        onClick={() => onSort({ sort: sortKey })}
        className={`group inline-flex items-center gap-1 ${numeric ? "flex-row-reverse" : ""}`}
      >
        {label}
        <span className={on ? "text-ink" : "invisible text-ink-muted group-hover:visible"}>
          {sortKey === "name" || sortKey === "earliest" ? (
            <ChevronUpIcon aria-hidden="true" className="size-4" />
          ) : (
            <ChevronDownIcon aria-hidden="true" className="size-4" />
          )}
        </span>
      </button>
    </th>
  );
}

interface Row {
  events: number;
  convicts: number;
  places: number;
}

/** What each kind is worth counting by. A convict has no convict count. */
function columnsFor(kind: Kind) {
  const events = { key: "events" as const, label: () => m.atlas_events(), value: (r: Row) => r.events };
  const convicts = { key: "convicts" as const, label: () => m.atlas_convicts(), value: (r: Row) => r.convicts };
  if (kind === "magistrate") {
    return [events, convicts,
      { key: "places" as const, label: () => m.atlas_districts(), value: (r: Row) => r.places }];
  }
  if (kind === "convict") {
    return [events,
      { key: "places" as const, label: () => m.atlas_places(), value: (r: Row) => r.places }];
  }
  return [events, convicts];
}

function kindLabel(kind: Kind) {
  return kind === "magistrate" ? m.kind_magistrates()
    : kind === "convict" ? m.kind_convicts()
    : kind === "district" ? m.kind_districts()
    : m.kind_places();
}
