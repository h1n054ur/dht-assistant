import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { AtlasGlobe, type AtlasPlace } from "@/client/components/globe/atlas-globe";
import { HistoricControl } from "@/client/components/globe/historic-control";
import { PHOTOREAL, type GroundChoice, type SheetId } from "@/shared/sheets";
import { AtlasPanel } from "@/client/components/panel/atlas-panel";
import { CiteButton } from "@/client/components/records/cite-button";
import { RecordDrawer } from "@/client/components/records/record-drawer";
import { MarkCard } from "@/client/components/map/mark-card";
import { Spinner } from "@/client/components/ui/spinner";
import { KeplerScrubber } from "@/client/components/timeline/kepler-scrubber";
import { api } from "@/client/lib/api";
import { useActiveOrganization } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";
import { boundYear, EPOCH_END, EPOCH_START, resolveBound } from "@/shared/search";
import { getLocale } from "@/client/paraglide/runtime.js";

export const Route = createFileRoute("/")({ component: Atlas });

function Atlas() {
  // A mark is a code and the layer it came from: the same code can be a place
  // and a district, and they are different objects with different questions.
  const [selected, setSelected] = useState<{
    code: string;
    kind: "place" | "district";
  } | null>(null);
  const [showRecords, setShowRecords] = useState(false);
  /**
   * The 1841 survey, off until asked for.
   *
   * Not in the URL yet, unlike the selection and the years. It is a way of
   * looking rather than a claim about the record, and "cite this view" should
   * mean the records the view is of.
   */
  const [historic, setHistoric] = useState(0.75);
  const [sheet, setSheet] = useState<GroundChoice | null>(null);

  /**
   * Google's photorealistic globe, asked for one session at a time.
   *
   * The key is not in the bundle. The server hands it over and counts the
   * handover, because Google bills the request that opens the tileset and
   * that request is the only thing anybody can meter -- their terms forbid
   * proxying the tiles themselves. Refused once the month's allowance is
   * spent, which is why this is a mutation rather than a boolean.
   */
  const grant = useMutation({
    mutationFn: async () => {
      const response = await api.photoreal.grant.$post();
      if (!response.ok) throw new Error("grant failed");
      return response.json();
    },
  });
  const number = new Intl.NumberFormat(getLocale());
  const { data: workspace } = useActiveOrganization();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  // Selection lives in the URL, not in a store. A pasted address has to
  // reproduce the exact view: that is the collaboration model for this tool,
  // and it is what makes a view citable.
  const selection = {
    district: search.district ?? [],
    magistrate: search.magistrate ?? [],
    convict: search.convict ?? [],
    from: search.from,
    to: search.to,
  };

  // Picking a new subject replaces the selection. Removing a chip from a
  // shared comparison should leave the other choices intact.
  const toggle = useCallback(
    (facet: "district" | "magistrate" | "convict", key: string) => {
      void navigate({
        search: (prev) => {
          const current: string[] = (prev[facet] as string[] | undefined) ?? [];
          if (current.includes(key)) {
            return { ...prev, [facet]: current.filter((value) => value !== key) };
          }
          return {
            ...prev,
            district: undefined,
            magistrate: undefined,
            convict: undefined,
            [facet]: [key],
          };
        },
        replace: true,
      });
    },
    [navigate],
  );

  // "Clear all" means all, the year range included -- that is what the word
  // says. Resetting time alone is the scrubber's own "Whole period" control.
  const clear = useCallback(() => {
    void navigate({
      search: (prev) => ({
        ...prev,
        district: undefined,
        magistrate: undefined,
        convict: undefined,
        from: EPOCH_START,
        to: EPOCH_END,
      }),
      replace: true,
    });
  }, [navigate]);

  const setYears = useCallback(
    (nextFrom: string, nextTo: string) => {
      void navigate({
        search: (prev) => ({ ...prev, from: nextFrom, to: nextTo }),
        replace: true,
      });
    },
    [navigate],
  );

  const summary = useQuery({
    queryKey: ["atlas", "summary", selection],
    queryFn: async () => {
      const response = await api.atlas.summary.$get({
        query: selection,
      });
      if (!response.ok) throw new Error("summary failed");
      return response.json();
    },
    // Keep the last good result on screen while the next loads, so changing
    // the range does not blank the view it was changed from.
    placeholderData: (previous) => previous,
  });

  const places = useQuery({
    queryKey: ["atlas", "places", selection],
    queryFn: async () => {
      const response = await api.atlas.places.$get({
        query: selection,
      });
      if (!response.ok) throw new Error("places failed");
      return response.json();
    },
    placeholderData: (previous) => previous,
  });

  /**
   * The path of whoever is being followed.
   *
   * Keyed on the person alone, not the years: the whole life is fetched once
   * and the map cuts it to the scrubber, so dragging a handle does not go back
   * to the network for a line it already has.
   */
  const journey = useQuery({
    queryKey: [
      "atlas",
      "journey",
      selection.convict,
      selection.magistrate,
    ],
    queryFn: async () => {
      const response = await api.atlas.journey.$get({
        query: {
          from: String(EPOCH_START),
          to: String(EPOCH_END),
          magistrate: selection.magistrate,
          convict: selection.convict,
        },
      });
      if (!response.ok) throw new Error("journey failed");
      return response.json();
    },
    placeholderData: (previous) => previous,
  });

  const onSelect = useCallback(
    (code: string | null, kind: "place" | "district") =>
      setSelected(code === null ? null : { code, kind }),
    [],
  );

  // Distinguish a failed query from an empty result or a slow response.
  if (summary.isError || places.isError) {
    return (
      <Centred>
        <p className="text-sm text-danger">{m.atlas_failed()}</p>
        <button
          type="button"
          onClick={() => {
            void summary.refetch();
            void places.refetch();
          }}
          className="mt-3 rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-raised"
        >
          {m.atlas_retry()}
        </button>
      </Centred>
    );
  }

  if (summary.isPending || places.isPending) {
    return <Centred><Spinner label={m.atlas_loading()} /></Centred>;
  }

  // Only the absence of a workspace empties the page.
  //
  // This used to fire whenever the selection matched nothing, which since the
  // header started following the selection meant a narrow year range replaced
  // the entire interface with "choose a workspace" -- wrong on its face, and a
  // dead end: the controls that would undo the filter were gone with it. A
  // filter that matches nothing leaves everything on screen and says so in the
  // header, which is where the count already lives.
  if (!workspace) {
    return (
      <Centred>
        <p className="text-sm text-ink-muted">{m.atlas_no_workspace()}</p>
      </Centred>
    );
  }

  /**
   * A workspace with nothing in it says so.
   *
   * Switching to an empty workspace previously rendered the full interface
   * over an empty map with zeroes in every count -- which reads as the switch
   * having failed rather than as the workspace being empty, and offers no way
   * on. The distinction that matters: no data at all is a different state from
   * a filter that matches nothing, and only the first is a dead end.
   */
  if (!summary.isPlaceholderData && summary.data.events === 0 && !selection.district.length &&
      !selection.magistrate.length && !selection.convict.length &&
      selection.from === String(EPOCH_START) && selection.to === String(EPOCH_END)) {
    return (
      <Centred>
        <p className="text-sm text-ink">{m.atlas_workspace_empty()}</p>
        <p className="mt-1 max-w-sm text-sm text-ink-muted">
          {m.atlas_workspace_empty_hint()}
        </p>
      </Centred>
    );
  }

  const list = places.data.places as AtlasPlace[];
  const missingDistricts = places.data.missingDistricts.filter(code => selection.district.includes(code));
  const allDistrictsMissing = selection.district.length > 0 && missingDistricts.length === selection.district.length;

  return (
    // h-full, not a viewport calculation: the parent <main> carries padding,
    // so viewport minus header overflows by exactly that padding. Filling the
    // parent is correct whatever the shell around it does.
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 border-b border-border bg-surface px-4 py-2 sm:px-6">
        <Stat
          value={number.format(summary.data.events)}
          label={m.atlas_events()}
          onClick={() => setShowRecords(true)}
        />
        <Stat value={number.format(summary.data.convicts)} label={m.atlas_convicts()} />
        <Stat value={number.format(summary.data.places)} label={m.atlas_places()} />
        <Stat value={number.format(summary.data.districts)} label={m.atlas_districts()} />
        <Stat
          value={number.format(summary.data.placed)}
          label={m.atlas_shown_on_map()}
          onClick={() => setShowRecords(true)}
        />
        <div className="ms-auto flex items-center gap-3">
          <CiteButton filters={selection} />
        </div>
        {summary.data.unplaced > 0 ? (
          <Stat
            value={number.format(summary.data.unplaced)}
            label={m.atlas_not_placed()}
            muted
          />
        ) : null}
        {summary.data.undated > 0 ? (
          <Stat
            value={number.format(summary.data.undated)}
            label={m.atlas_not_dated()}
            muted
          />
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row">
        <AtlasPanel
          selection={selection}
          missingDistricts={missingDistricts}
          onToggle={toggle}
          onClear={clear}
        />
        <div className="order-first flex min-h-[max(18rem,calc(100%-6rem))] min-w-0 flex-1 flex-col md:order-none md:min-h-0">
          {missingDistricts.length ? (
            <div role="status" className="max-h-32 shrink-0 overflow-y-auto border-b border-border bg-surface px-3 text-sm">
              {missingDistricts.map(code => (
                <div key={code} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="font-semibold text-ink">{m.district_not_found()}</span>
                  <code className="order-last w-full break-all text-xs text-ink-muted lg:order-none lg:w-auto lg:flex-1">{code}</code>
                  <button
                    type="button"
                    className="ms-auto text-accent underline underline-offset-2"
                    aria-label={`${m.filter_remove()}: ${code}`}
                    onClick={() => toggle("district", code)}
                  >
                    {m.filter_remove()}
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="relative min-h-0 flex-1">
            <AtlasGlobe
              places={list}
              selected={selected?.code ?? null}
              onSelect={onSelect}
              journey={allDistrictsMissing ? [] : journey.data?.steps ?? []}
              // The head of the trail is the end of the chosen range, so playing
              // the scrubber walks the subject forward through their own years.
              head={Date.parse(`${resolveBound(selection.to, "end")}T00:00:00Z`)}
              // The photorealistic globe is a ground, not a sheet: it replaces
              // the surface rather than being drawn over it, so it never reaches
              // the imagery layer.
              sheet={sheet === PHOTOREAL ? null : (sheet as SheetId | null)}
              historic={historic}
              photoreal={{
                on: sheet === PHOTOREAL && (grant.data?.allowed ?? false),
                key: grant.data?.key ?? null,
              }}
            />

            {/* Over the map, out of the way of the island. */}
            <div className="pointer-events-none absolute right-3 top-3">
              <HistoricControl
                sheet={sheet}
                opacity={historic}
                onSheet={(next) => {
                  setSheet(next);
                  // Asked once per page. The grant is the thing Google bills, and
                  // the tileset outlives every switch away and back after it.
                  if (next === PHOTOREAL && !grant.data) grant.mutate();
                }}
                onOpacity={setHistoric}
                photorealState={
                  grant.isPending
                    ? "asking"
                    : grant.data && !grant.data.allowed
                      ? "spent"
                      : "ready"
                }
              />
            </div>
            {selected ? (
              <MarkCard
                code={selected.code}
                kind={selected.kind}
                selection={selection}
                onFollow={(facet, key) => toggle(facet, key)}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </div>
          <p className="bg-surface text-ink border-border border-t px-3 py-1.5 text-xs leading-4">
            Australia terrain data © Commonwealth of Australia (Geoscience Australia) 2017.{" "}
            <a className="underline" href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">
              Terrain Tiles: all sources
            </a>
          </p>
        </div>
        {showRecords ? (
          <RecordDrawer filters={selection} onClose={() => setShowRecords(false)} />
        ) : null}
      </div>
      <KeplerScrubber
        from={selection.from}
        to={selection.to}
        onChange={setYears}
        selection={selection}
      />
    </div>
  );
}

function Centred({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center p-8 text-center">
      {children}
    </div>
  );
}

function Stat({
  value,
  label,
  muted,
  onClick,
}: {
  value: string;
  label: string;
  muted?: boolean;
  /** Present when the number can be opened; absent when it cannot. */
  onClick?: () => void;
}) {
  const inner = (
    <>
      <span
        className={`font-mono text-sm tabular-nums ${muted ? "text-ink-muted" : "text-ink"}`}
      >
        {value}
      </span>
      <span className="text-xs text-ink-muted">{label}</span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className="flex items-baseline gap-1.5 rounded px-1 -mx-1 hover:bg-surface-raised"
      title={label}
    >
      {inner}
    </button>
  ) : (
    <div className="flex items-baseline gap-1.5">{inner}</div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-end font-mono text-xs tabular-nums text-ink">{value}</dd>
    </div>
  );
}
