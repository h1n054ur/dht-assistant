import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ElasticList, type FacetValue } from "./elastic-list";
import {
  FilterChips,
  type ActiveFilter,
} from "@/client/components/ui/filter-chips";
import { api } from "@/client/lib/api";
import { Spinner } from "@/client/components/ui/spinner";
import { m } from "@/client/paraglide/messages.js";
import { getLocale } from "@/client/paraglide/runtime.js";

export interface PanelSelection {
  district: string[];
  magistrate: string[];
  convict: string[];
  /** A year, month or date -- see resolveBound in shared/search. */
  from: string;
  to: string;
}

/**
 * The side panel: three entity lists, stacked.
 *
 * Keep all the lists visible so a reader can see how each count changes.
 */
export function AtlasPanel({
  selection,
  missingDistricts,
  onToggle,
  onClear,
}: {
  selection: PanelSelection;
  missingDistricts: string[];
  onToggle: (facet: "district" | "magistrate" | "convict", key: string) => void;
  onClear: () => void;
}) {
  const number = new Intl.NumberFormat(getLocale());

  /**
   * Filter text is component state, not URL state.
   *
   * It is a way of finding something in a list, not part of the view being
   * described -- a shared link should reproduce what was selected, not what
   * was typed while looking for it. Debounced so a query runs when typing
   * pauses rather than on every keystroke.
   */
  const [queries, setQueries] = useState({ district: "", magistrate: "", convict: "" });
  const [debounced, setDebounced] = useState(queries);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(queries), 180);
    return () => clearTimeout(timer);
  }, [queries]);

  const setQuery = (facet: keyof typeof queries) => (value: string) =>
    setQueries((prev) => ({ ...prev, [facet]: value }));

  const facets = useQuery({
    queryKey: ["atlas", "facets", selection, debounced],
    queryFn: async () => {
      const response = await api.atlas.facets.$get({
        query: {
          ...selection,
          ...(debounced.district ? { qDistrict: debounced.district } : {}),
          ...(debounced.magistrate ? { qMagistrate: debounced.magistrate } : {}),
          ...(debounced.convict ? { qConvict: debounced.convict } : {}),
        },
      });
      if (!response.ok) throw new Error("facets failed");
      return response.json();
    },
    // Keeps the previous lists on screen while the next load runs, so a
    // selection does not blank the panel it was made in.
    placeholderData: (previous) => previous,
  });

  // Use the recorded name on each chip, even when the row is off screen.
  const label = (list: FacetValue[] | undefined, key: string) =>
    list?.find((v) => v.key === key)?.label ?? key;

  const chips: ActiveFilter[] = [
    ...selection.district.map((value) => ({
      key: `district:${value}`,
      facet: "district",
      value,
      missing: missingDistricts.includes(value),
      label: missingDistricts.includes(value) ? m.district_not_found() : m.panel_districts(),
      display: label(facets.data?.districts as FacetValue[] | undefined, value),
    })),
    ...selection.magistrate.map((value) => ({
      key: `magistrate:${value}`,
      facet: "magistrate",
      value,
      label: m.panel_magistrates(),
      display: label(facets.data?.magistrates as FacetValue[] | undefined, value),
    })),
    ...selection.convict.map((value) => ({
      key: `convict:${value}`,
      facet: "convict",
      value,
      label: m.panel_convicts(),
      display: label(facets.data?.convicts as FacetValue[] | undefined, value),
    })),
  ];

  return (
    <aside className="flex h-[60dvh] w-full shrink-0 flex-col border-e border-border bg-surface md:h-auto md:w-72">
      <div className="flex shrink-0 flex-col gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center justify-between">
          <span className="font-mono text-xs text-ink tabular-nums">
            {facets.data
              ? `${number.format(facets.data.selected)} ${m.panel_matching()}`
              : "—"}
          </span>
        </div>
        <FilterChips
          filters={chips}
          onRemove={(chip) =>
            onToggle(chip.facet as "district" | "magistrate" | "convict", chip.value)
          }
          onClear={onClear}
        />
      </div>

      {facets.isError ? (
        <p className="p-3 text-xs text-danger">{m.atlas_failed()}</p>
      ) : !facets.data ? (
        <Spinner size="small" label={m.atlas_loading()} />
      ) : (
        /*
         * Three lists sharing one column.
         *
         * Districts and convicts get an equal share and magistrates a little
         * more, because a magistrate is the subject this atlas is about and
         * its list is the one a reader works down. The old ratios gave
         * districts more than they needed and left the convicts clipped
         * against the scrubber.
         */
        <div className="flex min-h-0 flex-1 flex-col divide-y divide-border">
          <div className="flex min-h-0 flex-1 flex-col">
            <ElasticList
              title={m.panel_districts()}
              values={facets.data.districts as FacetValue[]}
              total={facets.data.totals.districts}
              available={facets.data.available.districts}
              selected={selection.district}
              onToggle={(key) => onToggle("district", key)}
              query={queries.district}
              onQuery={setQuery("district")}
              placeholder={m.facet_filter_districts()}
            />
          </div>
          <div className="flex min-h-0 flex-[1.3] flex-col">
            <ElasticList
              title={m.panel_magistrates()}
              values={facets.data.magistrates as FacetValue[]}
              total={facets.data.totals.magistrates}
              available={facets.data.available.magistrates}
              selected={selection.magistrate}
              onToggle={(key) => onToggle("magistrate", key)}
              query={queries.magistrate}
              onQuery={setQuery("magistrate")}
              placeholder={m.facet_filter_magistrates()}
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <ElasticList
              title={m.panel_convicts()}
              values={facets.data.convicts as FacetValue[]}
              total={facets.data.totals.convicts}
              available={facets.data.available.convicts}
              selected={selection.convict}
              onToggle={(key) => onToggle("convict", key)}
              query={queries.convict}
              onQuery={setQuery("convict")}
              placeholder={m.facet_filter_convicts()}
              emptyNote={m.panel_no_names()}
            />
          </div>
        </div>
      )}

    </aside>
  );
}
