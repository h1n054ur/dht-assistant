import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { MapIcon } from "@heroicons/react/24/outline";
import { api } from "@/client/lib/api";
import { Spinner } from "@/client/components/ui/spinner";
import { m } from "@/client/paraglide/messages.js";

/**
 * One page per magistrate, convict, place and district.
 *
 * The map answers "where and when"; this answers "who, and what else". They
 * are complementary rather than duplicative, which is the test a second view
 * has to pass -- and every fact here reaches the map or another page, so the
 * page is a junction rather than a terminus.
 *
 * Counts are over the whole record, never the current selection: a life does
 * not change because a year handle moved, and a link someone pastes must show
 * them what it showed you.
 */

export const Route = createFileRoute("/entity/$kind/$id")({ component: EntityPage });

const number = new Intl.NumberFormat();

function EntityPage() {
  const { kind, id } = Route.useParams();
  const navigate = useNavigate();

  const query = useQuery({
    queryKey: ["entity", kind, id],
    queryFn: async () => {
      const response = await api.entity[":kind"][":id"].$get({
        // The URL hands us a string; the API knows only four kinds. An
        // unknown one is answered with "nothing is identified as that"
        // rather than a type error the reader never sees.
        param: { kind: kind as "magistrate" | "convict" | "place" | "district", id },
      });
      if (!response.ok) throw new Error("entity failed");
      return response.json();
    },
  });

  if (query.isError) {
    return <Centred><p className="text-sm text-danger">{m.entity_failed()}</p></Centred>;
  }
  if (query.isPending) {
    return <Centred><Spinner label={m.entity_loading()} /></Centred>;
  }

  const entity = query.data.entity;
  if (!entity) {
    if (kind === "place" || kind === "district") {
      return (
        <Centred>
          <h1 className="font-serif text-xl font-semibold text-ink">
            {kind === "place" ? m.place_not_found() : m.district_not_found()}
          </h1>
          <p className="mt-2 max-w-sm text-sm text-ink-muted">{m.location_missing_hint()}</p>
          <code className="mt-3 max-w-full break-all text-xs text-ink-muted">{id}</code>
        </Centred>
      );
    }
    return <Centred><p className="text-sm text-ink-muted">{m.entity_missing({ id })}</p></Centred>;
  }

  /**
   * Back to the map, as this person.
   *
   * The whole point of an entity page in a coordinated interface is that it
   * hands you back to the view you came from with the selection changed.
   */
  const showOnMap = () => {
    const facet =
      entity.kind === "magistrate" ? "magistrate"
      : entity.kind === "convict" ? "convict"
      : entity.kind === "district" ? "district"
      : null;
    void navigate({
      to: "/",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        ...(facet ? { [facet]: [entity.id] } : {}),
      }),
    });
  };

  const span =
    entity.yearFrom === null ? null
    : entity.yearFrom === entity.yearTo ? String(entity.yearFrom)
    : `${entity.yearFrom}–${entity.yearTo}`;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <header className="border-b border-border pb-4">
        <p className="font-mono text-xs uppercase tracking-wide text-ink-muted">
          {kindLabel(entity.kind)}
        </p>
        <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink">
          {entity.name}
        </h1>
        {entity.subtitle ? (
          <p className="mt-0.5 text-sm text-ink-muted">{entity.subtitle}</p>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          <Stat value={number.format(entity.events)} label={m.atlas_events()} />
          {entity.kind !== "convict" ? (
            <Stat value={number.format(entity.convicts)} label={m.atlas_convicts()} />
          ) : null}
          {span ? <Stat value={span} label={m.mark_years()} /> : null}

          <div className="ms-auto flex items-center gap-3">
            {entity.kind !== "place" ? (
              <button
                type="button"
                onClick={showOnMap}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm text-ink hover:bg-accent/10"
              >
                <MapIcon aria-hidden="true" className="size-4" />
                {m.entity_show_on_map()}
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col gap-6">
          {entity.facts.length ? (
            <Section title={m.entity_record()}>
              <dl className="flex flex-col gap-1.5">
                {entity.facts.map((fact) => (
                  <div key={fact.label} className="flex items-baseline justify-between gap-3">
                    <dt className="shrink-0 text-xs text-ink-muted">{fact.label}</dt>
                    <dd className="text-end text-sm text-ink">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          ) : null}
        </div>

        <div className="flex flex-col gap-6">
          {entity.stints.length ? (
            <Section
              title={entity.kind === "magistrate" ? m.entity_sat_in() : m.entity_was_at()}
            >
              <PeerList
                rows={entity.stints.map((stint) => ({
                  id: stint.code,
                  name: stint.name,
                  events: stint.events,
                  detail: stint.yearFrom
                    ? stint.yearFrom === stint.yearTo
                      ? String(stint.yearFrom)
                      : `${stint.yearFrom}–${stint.yearTo}`
                    : null,
                }))}
                kind={entity.kind === "magistrate" ? "district" : "place"}
              />
            </Section>
          ) : null}

          {entity.coDistrict.length ? (
            <Section title={m.entity_co_district()} note={m.entity_co_district_note()}>
              <PeerList
                rows={entity.coDistrict.map((peer) => ({
                  id: peer.id, name: peer.name, events: peer.events,
                  detail: [peer.where, peer.yearFrom ? `${peer.yearFrom}–${peer.yearTo}` : null]
                    .filter(Boolean).join(" · ") || null,
                }))}
                kind="magistrate"
              />
            </Section>
          ) : null}

          {entity.counterparts.length ? (
            <Section title={m.entity_heard_by()}>
              <PeerList
                rows={entity.counterparts.map((peer) => ({
                  id: peer.id, name: peer.name, events: peer.events,
                  detail: peer.yearFrom ? `${peer.yearFrom}–${peer.yearTo}` : null,
                }))}
                kind="magistrate"
              />
            </Section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Every row is a link. A page that lists names you cannot follow is a table. */
function PeerList({
  rows,
  kind,
}: {
  rows: Array<{ id: string; name: string; events: number; detail: string | null }>;
  kind: string;
}) {
  return (
    <ul className="flex flex-col">
      {rows.map((row) => (
        <li key={`${kind}-${row.id}`}>
          <Link
            to="/entity/$kind/$id"
            params={{ kind, id: row.id }}
            className="flex items-baseline justify-between gap-3 rounded px-1 py-1.5 hover:bg-accent/10"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm text-ink">{row.name}</span>
              {row.detail ? (
                <span className="block truncate text-xs text-ink-muted">{row.detail}</span>
              ) : null}
            </span>
            <span className="shrink-0 font-mono text-xs tabular-nums text-ink-muted">
              {number.format(row.events)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="font-serif text-base font-semibold text-ink">{title}</h2>
      {note ? <p className="mt-0.5 mb-2 text-xs text-ink-muted">{note}</p> : null}
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="font-mono text-sm tabular-nums text-ink">{value}</span>
      <span className="text-xs text-ink-muted">{label}</span>
    </span>
  );
}

function kindLabel(kind: string) {
  return kind === "magistrate" ? m.kind_magistrate()
    : kind === "convict" ? m.kind_convict()
    : kind === "district" ? m.kind_district()
    : m.kind_place();
}

function Centred({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center p-8 text-center">
      {children}
    </div>
  );
}
