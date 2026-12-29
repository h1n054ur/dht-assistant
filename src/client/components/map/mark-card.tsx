import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/client/lib/api";
import type { PanelSelection } from "@/client/components/panel/atlas-panel";
import { m } from "@/client/paraglide/messages.js";

/**
 * What one mark is, answered in the terms of the thing it stands for.
 *
 * The card used to render a single shape -- name, type, count, coordinates --
 * for every mark on the map, so clicking a magistrate's bench told you it was
 * a place with a latitude. A bench and a place are opposite ends of the same
 * record: the useful thing to know about a court is who sat on it, and about a
 * place, which court heard what happened there. Each side asks for the other.
 */
export function MarkCard({
  code,
  kind,
  selection,
  onFollow,
  onClose,
}: {
  code: string;
  kind: "place" | "district";
  selection: PanelSelection;
  /** Turn the mark into a filter, which is the point of clicking it. */
  onFollow: (facet: "district" | "magistrate", key: string) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const mark = useQuery({
    queryKey: ["atlas", "mark", code, kind, selection],
    queryFn: async () => {
      const response = await api.atlas.mark.$get({
        query: {
          code,
          kind,
          ...selection,
        },
      });
      if (!response.ok) throw new Error("mark failed");
      const result = await response.json();
      if (!result.mark) {
        // Another session may have replaced the file since the map loaded.
        // Refresh the selection without triggering this same request again.
        void queryClient.invalidateQueries({
          queryKey: ["atlas"],
          predicate: ({ queryKey }) => queryKey[1] !== "mark",
        });
      }
      return result;
    },
  });

  const data = mark.data?.mark ?? null;
  const number = new Intl.NumberFormat();
  // Following one person narrows every count on this card to that person, and
  // the card should say so rather than let the number look like the whole
  // record for the place.
  const followed = selection.convict.length === 1 || selection.magistrate.length === 1;

  return (
    <aside className={`absolute end-4 bottom-4 flex w-72 max-w-[calc(100%-2rem)] flex-col overflow-y-auto rounded-lg border border-border bg-surface/95 p-4 shadow-lg backdrop-blur ${data ? "top-4" : "max-h-[calc(100%-2rem)]"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-serif text-base font-semibold text-ink">
            {mark.isPending ? m.mark_loading() : mark.isError ? m.entity_failed()
              : data ? data.name ?? code
              : kind === "district" ? m.district_not_found() : m.place_not_found()}
          </h2>
          {data ? (
            <p className="mt-0.5 text-xs text-ink-muted">
              {kind === "district" ? m.mark_is_bench()
                : data.exact ? m.atlas_exact_place() : m.atlas_derived_place()}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={m.card_close()}
          className="-me-1 -mt-1 rounded p-1 text-ink-muted hover:bg-border/50 hover:text-ink"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>

      {mark.isSuccess && !data ? (
        <>
          <p className="mt-4 text-sm text-ink-muted">{m.location_missing_hint()}</p>
          <code className="mt-3 break-all text-xs text-ink-muted">{code}</code>
        </>
      ) : null}
      {data ? (
        <>
          <dl className="mt-3 flex flex-col gap-1 border-t border-border pt-3 text-sm">
            <Row
              label={kind === "district" ? m.mark_cases_heard() : m.mark_offences_here()}
              value={number.format(data.events)}
            />
            <Row label={m.atlas_convicts()} value={number.format(data.convicts)} />
            {data.yearFrom !== null ? (
              <Row
                label={m.mark_years()}
                value={
                  data.yearFrom === data.yearTo
                    ? String(data.yearFrom)
                    : `${data.yearFrom}–${data.yearTo}`
                }
              />
            ) : null}
            {kind === "place" && data.placeType ? (
              <Row label={m.mark_type()} value={data.placeType} />
            ) : null}
          </dl>

          {followed ? (
            <p className="mt-2 text-xs text-ink-muted">{m.mark_within_selection()}</p>
          ) : null}

          {data.related.length ? (
            <section className="mt-4 border-t border-border pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                {data.relatedKind === "magistrate"
                  ? m.mark_who_sat_here()
                  : m.mark_heard_by()}
              </h3>
              {/*
                The bench roll is deliberately not narrowed by the magistrate
                filter -- narrowing it would leave only the man already
                selected, which answers nothing. Said out loud, because a
                related count larger than the count above it otherwise looks
                like a bug.
              */}
              {data.relatedKind === "magistrate" && selection.magistrate.length ? (
                <p className="mt-1 text-xs text-ink-muted">{m.mark_all_magistrates()}</p>
              ) : null}
              <ul className="mt-1.5 flex flex-col">
                {data.related.map((r) => (
                  <li key={r.key}>
                    <button
                      type="button"
                      onClick={() => onFollow(data.relatedKind, r.key)}
                      className="flex w-full items-baseline justify-between gap-2 rounded px-1 py-1 text-start text-sm text-ink hover:bg-accent/10"
                    >
                      <span className="truncate">{r.name}</span>
                      <span className="font-mono text-xs tabular-nums text-ink-muted">
                        {number.format(r.events)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {kind === "district" ? (
            <button
              type="button"
              onClick={() => onFollow("district", data.code)}
              className="mt-4 rounded border border-border px-2 py-1.5 text-sm text-ink hover:bg-accent/10"
            >
              {selection.district.includes(data.code)
                ? m.mark_stop_following()
                : m.mark_follow_district()}
            </button>
          ) : null}

          <p className="mt-3 border-t border-border pt-2 font-mono text-[11px] break-all text-ink-muted">
            {data.code} · {data.lat.toFixed(4)}, {data.lon.toFixed(4)}
          </p>
        </>
      ) : null}
    </aside>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="font-mono text-sm tabular-nums text-ink">{value}</dd>
    </div>
  );
}
