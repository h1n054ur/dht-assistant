import {
  Combobox,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
  Dialog,
  DialogBackdrop,
  DialogPanel,
} from "@headlessui/react";
import { ChevronRightIcon, MagnifyingGlassIcon } from "@heroicons/react/20/solid";
import { FaceFrownIcon, MapIcon } from "@heroicons/react/24/outline";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useState } from "react";
import { api } from "@/client/lib/api";
import { m } from "@/client/paraglide/messages.js";

/**
 * A preview of whatever is highlighted.
 *
 * The list can only show a name and a number. Two people with one surname, or four
 * places called Port Arthur, are told apart by what they did and when -- so the
 * highlighted row is fetched in full and shown beside the list, and the reader
 * decides before navigating rather than after.
 *
 * Its own query, keyed on the highlighted row, so arrowing down a list does not
 * refetch anything already seen.
 */
function Preview({ hit }: { hit: Hit }) {
  const query = useQuery({
    queryKey: ["entity", hit.kind, hit.id],
    queryFn: async () => {
      const response = await api.entity[":kind"][":id"].$get({
        param: { kind: hit.kind, id: hit.id },
      });
      if (!response.ok) throw new Error("entity failed");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const entity = query.data?.entity ?? null;
  const number = new Intl.NumberFormat();
  const span =
    !entity || entity.yearFrom === null ? null
    : entity.yearFrom === entity.yearTo ? String(entity.yearFrom)
    : `${entity.yearFrom}–${entity.yearTo}`;

  return (
    <div className="hidden h-96 w-1/2 flex-none flex-col divide-y divide-border overflow-y-auto sm:flex">
      <div className="flex-none p-6 text-center">
        <h2 className="font-serif text-base font-semibold text-ink">{hit.name}</h2>
        <p className="text-sm/6 text-ink-muted">
          {KIND_LABEL[hit.kind]?.() ?? hit.kind}
          {hit.detail ? ` · ${hit.detail}` : ""}
        </p>
      </div>

      <div className="flex flex-auto flex-col justify-between p-6">
        {entity === null ? (
          <p className="text-sm text-ink-muted">
            {query.isPending ? m.entity_loading() : m.search_no_detail()}
          </p>
        ) : (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm text-ink">
            <dt className="col-end-1 font-semibold text-ink">{m.atlas_events()}</dt>
            <dd className="font-mono tabular-nums">{number.format(entity.events)}</dd>

            {entity.kind !== "convict" ? (
              <>
                <dt className="col-end-1 font-semibold text-ink">{m.atlas_convicts()}</dt>
                <dd className="font-mono tabular-nums">{number.format(entity.convicts)}</dd>
              </>
            ) : null}

            {span ? (
              <>
                <dt className="col-end-1 font-semibold text-ink">{m.mark_years()}</dt>
                <dd className="font-mono tabular-nums">{span}</dd>
              </>
            ) : null}

            {/* The two or three facts that actually tell one record from
                another. The rest is on the page itself. */}
            {entity.facts.slice(0, 3).map((fact) => (
              <Fragment key={fact.label}>
                <dt className="col-end-1 font-semibold text-ink">{fact.label}</dt>
                <dd className="truncate">{fact.value}</dd>
              </Fragment>
            ))}

            {entity.stints.length ? (
              <>
                <dt className="col-end-1 font-semibold text-ink">
                  {entity.kind === "magistrate" ? m.entity_sat_in() : m.entity_was_at()}
                </dt>
                <dd className="truncate">
                  {entity.stints.slice(0, 3).map((s) => s.name).join(", ")}
                </dd>
              </>
            ) : null}
          </dl>
        )}

        <p className="mt-4 text-xs text-ink-muted">{m.search_open_hint()}</p>
      </div>
    </div>
  );
}

/**
 * Finding a person by name, from anywhere.
 *
 * Tailwind Plus's grouped command palette, on Headless UI's Combobox -- so the
 * keyboard behaviour, focus management and ARIA wiring are the library's
 * rather than a second hand-rolled implementation that gets one of them wrong.
 * Only the palette and the empty states are ours.
 *
 * Grouped by kind because the three answer different questions, and a flat
 * list mixing a convict into a run of magistrates reads as a mistake.
 *
 * The three panel lists filter what is already on screen; this finds what is
 * not. Different acts, so this navigates to a page rather than changing the
 * selection, and the panel filters stay where they are.
 */

/** The four things the atlas talks about. The API knows no others. */
type Kind = "magistrate" | "convict" | "place" | "district";

interface Hit {
  kind: Kind;
  id: string;
  name: string;
  detail: string | null;
  events: number;
}

const KIND_LABEL: Record<Kind, () => string> = {
  magistrate: () => m.kind_magistrates(),
  convict: () => m.kind_convicts(),
  place: () => m.kind_places(),
  district: () => m.kind_districts(),
};

/** The order groups appear in, whatever order the ranking returns them. */
const KIND_ORDER: Kind[] = ["magistrate", "convict", "district", "place"];

export function EntitySearch() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");

  // 200ms: faster than this and the request outruns the typing; slower and the
  // list visibly lags behind it.
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  /** ⌘K and / -- the two conventions a reader already has. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if ((event.key === "k" && (event.metaKey || event.ctrlKey)) ||
          (event.key === "/" && !typing)) {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = useQuery({
    queryKey: ["search", term],
    enabled: open && term.length > 1,
    queryFn: async () => {
      const response = await api.search.$get({ query: { q: term, limit: "12" } });
      if (!response.ok) throw new Error("search failed");
      return response.json();
    },
    placeholderData: (previous) => previous,
  });

  const hits: Hit[] = term.length > 1 ? ((results.data?.hits ?? []) as Hit[]) : [];
  const groups = KIND_ORDER.map((kind) => [kind, hits.filter((h) => h.kind === kind)] as const)
    .filter(([, rows]) => rows.length > 0);

  const close = () => {
    setOpen(false);
    setQuery("");
    setTerm("");
  };

  return (
    <>
      {/* The header affordance. A button rather than an input, because the
          input lives in the palette -- two focusable fields that both look
          like search is one too many. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full max-w-md items-center gap-2 rounded-md border border-border bg-surface-raised px-3 py-1.5 text-start text-sm text-ink-muted hover:border-ink-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
      >
        <MagnifyingGlassIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">{m.search_placeholder()}</span>
        <kbd className="ms-auto hidden shrink-0 rounded border border-border px-1.5 font-mono text-[11px] text-ink-muted sm:block">
          /
        </kbd>
      </button>

      <Dialog transition className="relative z-50" open={open} onClose={close}>
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-ink/25 transition-opacity data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in"
        />

        <div className="fixed inset-0 z-50 w-screen overflow-y-auto p-4 sm:p-6 md:p-20">
          <DialogPanel
            transition
            className="mx-auto max-w-3xl transform divide-y divide-border overflow-hidden rounded-xl bg-surface shadow-2xl ring-1 ring-border transition-all data-closed:scale-95 data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in"
          >
            <Combobox
              onChange={(hit: Hit | null) => {
                if (!hit) return;
                close();
                void navigate({
                  to: "/entity/$kind/$id",
                  params: { kind: hit.kind, id: hit.id },
                });
              }}
            >
              {({ activeOption }: { activeOption: Hit | null }) => (
                <>
                  <div className="grid grid-cols-1">
                    <ComboboxInput
                      autoFocus
                      value={query}
                      className="col-start-1 row-start-1 h-12 w-full bg-transparent pe-4 ps-11 text-base text-ink outline-hidden placeholder:text-ink-muted sm:text-sm"
                      placeholder={m.search_placeholder()}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                    <MagnifyingGlassIcon
                      aria-hidden="true"
                      className="pointer-events-none col-start-1 row-start-1 ms-4 size-5 self-center text-ink-muted"
                    />
                  </div>

                  {term.length <= 1 ? (
                    <div className="border-t border-border px-6 py-12 text-center text-sm sm:px-14">
                      <MapIcon aria-hidden="true" className="mx-auto size-6 text-ink-muted" />
                      <p className="mt-4 font-semibold text-ink">{m.search_prompt()}</p>
                      <p className="mt-2 text-ink-muted">{m.search_prompt_note()}</p>
                    </div>
                  ) : null}

                  {groups.length > 0 ? (
                    /* hold keeps the highlighted row highlighted while the
                       pointer is over the preview, so reading it does not
                       clear the thing being read. */
                    <ComboboxOptions
                      as="div"
                      static
                      hold
                      className="flex transform-gpu divide-x divide-border"
                    >
                      <div
                        className={`max-h-96 min-w-0 flex-auto scroll-py-4 overflow-y-auto ${
                          activeOption ? "sm:h-96" : ""
                        }`}
                      >
                        {groups.map(([kind, rows]) => (
                          <div key={kind}>
                            <h2 className="bg-surface-raised px-4 py-2 text-xs font-semibold text-ink">
                              {KIND_LABEL[kind]?.() ?? kind}
                            </h2>
                            <div className="text-sm text-ink">
                              {rows.map((hit) => (
                                <ComboboxOption
                                  as="div"
                                  key={`${hit.kind}-${hit.id}`}
                                  value={hit}
                                  className="group flex cursor-default items-center gap-3 px-4 py-2 select-none data-focus:bg-accent-soft data-focus:outline-hidden"
                                >
                                  <span className="min-w-0 flex-auto truncate">{hit.name}</span>
                                  {hit.events > 0 ? (
                                    <span className="shrink-0 font-mono text-xs tabular-nums text-ink-muted">
                                      {new Intl.NumberFormat().format(hit.events)}
                                    </span>
                                  ) : null}
                                  <ChevronRightIcon
                                    aria-hidden="true"
                                    className="hidden size-5 flex-none text-ink-muted group-data-focus:block"
                                  />
                                </ComboboxOption>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>

                      {activeOption ? <Preview hit={activeOption} /> : null}
                    </ComboboxOptions>
                  ) : null}

                  {term.length > 1 && groups.length === 0 && !results.isFetching ? (
                    <div className="border-t border-border px-6 py-12 text-center text-sm sm:px-14">
                      <FaceFrownIcon aria-hidden="true" className="mx-auto size-6 text-ink-muted" />
                      <p className="mt-4 font-semibold text-ink">{m.search_none_found()}</p>
                      <p className="mt-2 text-ink-muted">{m.search_none_note()}</p>
                    </div>
                  ) : null}
                </>
              )}
            </Combobox>
          </DialogPanel>
        </div>
      </Dialog>
    </>
  );
}
