import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";
import type { Ctx, Deps } from "../context";
import { boundYear, EPOCH_END, EPOCH_START, resolveBound } from "../../shared/search";
import { conditions, facetQuery, withinWindow } from "./facets";

/** See facets.ts: Drizzle expands a bare array into one param per element. */
const arr = (values: string[]) => sql`${sql.param(values)}::text[]`;
import { withTenant } from "../db";
import { findPort } from "../lib/ports";

/**
 * The atlas read API.
 *
 * Every query goes through withTenant, which opens a transaction and sets
 * app.tenant_id with SET LOCAL. Row-level security is the backstop, not the
 * mechanism: if a query here forgot its workspace the policy would return
 * nothing rather than another workspace's rows.
 */

const PlaceSchema = z.object({
  code: z.string(),
  name: z.string().nullable(),
  kind: z.enum(["place", "district"]),
  lat: z.number(),
  lon: z.number(),
  /** False for a district centroid: "somewhere in this district", not "here". */
  exact: z.boolean(),
  placeType: z.string().nullable(),
  events: z.number(),
  yearFrom: z.number().nullable(),
  yearTo: z.number().nullable(),
});

/** A mark, answered in the terms of what it is. */
const MarkSchema = z.object({
  code: z.string(),
  name: z.string().nullable(),
  kind: z.enum(["place", "district"]),
  exact: z.boolean(),
  placeType: z.string().nullable(),
  lat: z.number(),
  lon: z.number(),
  events: z.number(),
  convicts: z.number(),
  yearFrom: z.number().nullable(),
  yearTo: z.number().nullable(),
  /**
   * The other side of the record.
   *
   * A bench is worth clicking to learn who sat on it; a place, to learn which
   * bench heard what happened there. The two questions are opposites, so the
   * layer decides which one is answered.
   */
  relatedKind: z.enum(["magistrate", "district"]),
  related: z.array(
    z.object({ key: z.string(), name: z.string(), events: z.number() }),
  ),
});

const StepSchema = z.object({
  /** Where, resolved to a drawable point. */
  code: z.string(),
  name: z.string().nullable(),
  kind: z.enum(["place", "district"]),
  lat: z.number(),
  lon: z.number(),
  exact: z.boolean(),
  year: z.number(),
  /** The date if the record carries one; many carry only a year. */
  on: z.string().nullable(),
  /** How many offences at this stop before the person moved on. */
  events: z.number(),
});

const SummarySchema = z.object({
  events: z.number(),
  placed: z.number(),
  convicts: z.number(),
  places: z.number(),
  districts: z.number(),
  yearMin: z.number().nullable(),
  yearMax: z.number().nullable(),
  /** Events that cannot be drawn. Shown, never quietly dropped. */
  unplaced: z.number(),
  undated: z.number(),
});

export function atlasRoutes({ db }: Deps) {
  return new OpenAPIHono<Ctx>()
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/summary",
        tags: ["atlas"],
        summary: "Totals for the current selection, including what cannot be shown",
        // The header answers to the selection like everything else. Static
        // totals beside a filtered panel is two views disagreeing about what
        // is on screen, and the header is the one people read first.
        request: { query: facetQuery },
        responses: {
          200: {
            content: { "application/json": { schema: SummarySchema } },
            description: "Dataset totals.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        if (!workspaceId) {
          return c.json(
            {
              events: 0, placed: 0, convicts: 0, places: 0, districts: 0,
              yearMin: null, yearMax: null, unplaced: 0, undated: 0,
            },
            200,
          );
        }

        const f = c.req.valid("query");
        const rows = await withTenant(db, workspaceId, async (tx) => {
          const result = await tx.execute(sql`
            select count(*) as events,
                   count(distinct convict_id) as convicts,
                   count(distinct place_code) as places,
                   count(distinct district_code) as districts,
                   min(year) as year_min,
                   max(year) filter (where year <= 1900) as year_max,
                   count(*) filter (where placed) as placed,
                   count(*) filter (where year is null) as undated
              from atlas_events e ${conditions(f)}
          `);
          return result.rows as Array<Record<string, unknown>>;
        });

        const r = rows[0] ?? {};
        const num = (v: unknown) => Number(v ?? 0);
        const events = num(r.events);
        const placed = num(r.placed);
        return c.json(
          {
            events,
            placed,
            convicts: num(r.convicts),
            places: num(r.places),
            districts: num(r.districts),
            yearMin: r.year_min === null ? null : num(r.year_min),
            yearMax: r.year_max === null ? null : num(r.year_max),
            unplaced: events - placed,
            undated: num(r.undated),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/places",
        tags: ["atlas"],
        summary: "Places with coordinates and their event counts",
        // The map answers to the same selection as the panel. A filter that
        // changed the lists but not the map would be two views disagreeing
        // about what is selected, which is the coordination failure the whole
        // design exists to avoid.
        request: { query: facetQuery },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({ places: z.array(PlaceSchema), missingDistricts: z.array(z.string()) }),
              },
            },
            description: "Places, counted within the requested year range.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        if (!workspaceId) return c.json({ places: [], missingDistricts: [] }, 200);

        const f = c.req.valid("query");


        const rows = await withTenant(db, workspaceId, async (tx) => {
          /**
           * Both layers, always, each counted by its own question.
           *
           * A place is counted by how many offences happened there; a district
           * by how many cases its bench heard. They are different questions
           * and need separate aggregates.
           *
           * Everything is returned, including places at zero. The client dims
           * rather than removes, because a filter that empties the map hides
           * the context that makes the remainder legible.
           */
          /**
           * Counted in one pass, not once per place.
           *
           * Aggregating once and joining is the same answer, and it is the
           * shape the question actually has: how many events fell at each
           * code, asked once.
           *
           * A place is counted by the offences that happened there and a
           * district by the cases its bench heard. Different questions, so
           * two aggregates rather than one switched by kind.
           */
          const result = await tx.execute(sql`
            with ev as (
              select place_code, place_kind, district_code
                from atlas_events e
               where ${withinWindow(f)}
                 and (coalesce(array_length(${arr(f.district)}, 1), 0) = 0
                      or e.district_code = any(${arr(f.district)}))
                 and (coalesce(array_length(${arr(f.magistrate)}, 1), 0) = 0
                      or e.magistrate_ids && ${arr(f.magistrate)})
                 and (coalesce(array_length(${arr(f.convict)}, 1), 0) = 0
                      or e.convict_id = any(${arr(f.convict)}))
            ),
            by_place as materialized (
              select place_code as code, count(*) as events
                from ev where place_kind = 'place' and place_code is not null
               group by 1
            ),
            by_district as materialized (
              select district_code as code, count(*) as events
                from ev where district_code is not null
               group by 1
            )
            select p.code, p.name, p.kind, p.lat, p.lon, p.exact,
                   p.place_type, p.year_from, p.year_to,
                   coalesce(
                     case when p.kind = 'district' then d.events else b.events end,
                     0) as events
              from atlas_places p
              left join by_place b     on p.kind = 'place'    and b.code = p.code
              left join by_district d  on p.kind = 'district'  and d.code = p.code
             where (p.lat is not null and p.lon is not null)
                or (p.kind = 'district' and p.code = any(${arr(f.district)}))
             order by events desc
          `);
          return result.rows as Array<Record<string, unknown>>;
        });

        // A selected district can exist without a map point or any matches
        // in the current year range. Only a missing code makes the link stale.
        const districts = new Set(rows.filter(r => r.kind === "district").map(r => r.code));
        return c.json(
          {
            missingDistricts: f.district.filter(code => !districts.has(code)),
            places: rows.filter(r => r.lat !== null && r.lon !== null).map((r) => ({
              code: String(r.code),
              name: r.name === null ? null : String(r.name),
              kind: (r.kind === "district" ? "district" : "place") as
                | "place"
                | "district",
              lat: Number(r.lat),
              lon: Number(r.lon),
              exact: Boolean(r.exact),
              placeType: r.place_type === null ? null : String(r.place_type),
              events: Number(r.events ?? 0),
              yearFrom: r.year_from ? Number(r.year_from) : null,
              yearTo: r.year_to ? Number(r.year_to) : null,
            })),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/mark",
        tags: ["atlas"],
        summary: "What one mark on the map is",
        /**
         * A bench and a place are not the same object with different
         * coordinates, and answering both with "name, type, count" told nobody
         * anything they could not already see. A district is a court: the
         * useful fact is who sat on it. A place is where something happened:
         * the useful fact is which court heard it.
         *
         * Counted inside the current selection, so clicking a mark while
         * following one convict answers "what happened to HIM here", not
         * "what ever happened here".
         */
        request: {
          query: facetQuery.extend({
            code: z.string(),
            kind: z.enum(["place", "district"]),
          }),
        },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({ mark: MarkSchema.nullable() }),
              },
            },
            description: "One mark, answered in its own terms.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        if (!workspaceId) return c.json({ mark: null }, 200);

        const f = c.req.valid("query");
        const isDistrict = f.kind === "district";
        // Which column locates an event at this mark. A district holds the
        // cases its bench heard; a place holds the offences committed there.
        const at = isDistrict ? sql`e.district_code` : sql`e.place_code`;

        const result = await withTenant(db, workspaceId, async (tx) => {
          const facts = await tx.execute(sql`
            select p.code, p.name, p.kind, p.exact, p.place_type, p.lat, p.lon,
                   count(e.source_id) as events,
                   count(distinct e.convict_id) as convicts,
                   min(e.year) as year_from,
                   max(e.year) as year_to
              from atlas_places p
              left join atlas_events e
                on e.workspace_id = p.workspace_id
               and ${at} = p.code
               and ${withinWindow(f)}
               and (coalesce(array_length(${arr(f.district)}, 1), 0) = 0
                    or e.district_code = any(${arr(f.district)}))
               and (coalesce(array_length(${arr(f.magistrate)}, 1), 0) = 0
                    or e.magistrate_ids && ${arr(f.magistrate)})
               and (coalesce(array_length(${arr(f.convict)}, 1), 0) = 0
                    or e.convict_id = any(${arr(f.convict)}))
             where p.workspace_id = ${workspaceId}
               and p.code = ${f.code}
               and p.kind = ${f.kind}
               and p.lat is not null and p.lon is not null
             group by p.code, p.name, p.kind, p.exact, p.place_type, p.lat, p.lon
          `);
          const row = (facts.rows as Array<Record<string, unknown>>)[0];
          if (!row) return null;

          /**
           * Who sat here, or where this was heard.
           *
           * Officials are resolved through the tenant-scoped projection.
           */
          const related = await tx.execute(
            isDistrict
              ? sql`
                  select em.magistrate_key as key,
                         coalesce(
                           nullif(btrim(m.name), ''),
                           em.magistrate_key) as name,
                         count(*) as events
                    from atlas_event_magistrates em
                    left join atlas_officials m on m.person_id = em.magistrate_person
                   where em.workspace_id = ${workspaceId}
                     and em.district_code = ${f.code}
                     -- The magistrate bridge carries no date, only a year, so
                     -- this is the window's year span rather than its days.
                     and em.year between ${boundYear(f.from, "start")}
                                     and ${boundYear(f.to, "end")}
                     and (coalesce(array_length(${arr(f.convict)}, 1), 0) = 0
                          or em.convict_id = any(${arr(f.convict)}))
                   group by 1, 2
                   order by count(*) desc
                   limit 6
                `
              : sql`
                  -- Prefer the place lookup when an event has no district name.
                  select e.district_code as key,
                         coalesce(nullif(d.name, ''), nullif(e.district_name, ''),
                                  e.district_code) as name,
                         count(*) as events
                    from atlas_events e
                    left join atlas_places d
                      on d.workspace_id = e.workspace_id
                     and d.kind = 'district'
                     and d.code = e.district_code
                   where e.workspace_id = ${workspaceId}
                     and e.place_code = ${f.code}
                     and e.district_code is not null
                     and e.year between ${boundYear(f.from, "start")}
                                     and ${boundYear(f.to, "end")}
                     and (coalesce(array_length(${arr(f.magistrate)}, 1), 0) = 0
                          or e.magistrate_ids && ${arr(f.magistrate)})
                     and (coalesce(array_length(${arr(f.convict)}, 1), 0) = 0
                          or e.convict_id = any(${arr(f.convict)}))
                   group by 1, 2
                   order by count(*) desc
                   limit 6
                `,
          );

          return {
            code: String(row.code),
            name: row.name === null ? null : String(row.name),
            kind: (row.kind === "district" ? "district" : "place") as
              | "place"
              | "district",
            exact: Boolean(row.exact),
            placeType: row.place_type === null ? null : String(row.place_type),
            lat: Number(row.lat),
            lon: Number(row.lon),
            events: Number(row.events ?? 0),
            convicts: Number(row.convicts ?? 0),
            yearFrom: row.year_from === null ? null : Number(row.year_from),
            yearTo: row.year_to === null ? null : Number(row.year_to),
            relatedKind: (isDistrict ? "magistrate" : "district") as
              | "magistrate"
              | "district",
            related: (related.rows as Array<Record<string, unknown>>).map((r) => ({
              key: String(r.key),
              name: String(r.name),
              events: Number(r.events),
            })),
          };
        });

        return c.json({ mark: result }, 200);
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/voyages",
        tags: ["atlas"],
        summary: "Ships' routes, resolved from port names to points",
        /**
         * The passage, drawn as it was sailed.
         *
         * Voyages follow their recorded port calls rather than a straight line
         * between departure and arrival.
         *
         * Ports that the gazetteer does not know are returned by name with no
         * point, so the caller can say which -- rather than a leg silently
         * going missing from the line.
         */
        request: { query: facetQuery },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  voyages: z.array(
                    z.object({
                      id: z.string(),
                      ship: z.string().nullable(),
                      year: z.number().nullable(),
                      departedOn: z.string().nullable(),
                      stops: z.array(
                        z.object({
                          name: z.string(),
                          lat: z.number().nullable(),
                          lon: z.number().nullable(),
                        }),
                      ),
                    }),
                  ),
                  /** Port names in the routes that the gazetteer cannot place. */
                  unknownPorts: z.array(z.string()),
                }),
              },
            },
            description: "Routes as ordered stops.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        if (!workspaceId) return c.json({ voyages: [], unknownPorts: [] }, 200);

        const f = c.req.valid("query");
        const rows = await withTenant(db, workspaceId, async (tx) => {
          /**
           * The routes belonging to the selection.
           *
           * Following a convict draws the ship *they* came on. Drawing all
           * voyages would say the same thing whoever was selected,
           * which is the failure the map model exists to prevent: a mark means
           * what its layer means, and a voyage means "this person crossed by
           * this route".
           */
          const result = await tx.execute(sql`
            select v.voyage_id, v.ship, v.route, v.year, v.departed_on
              from atlas_voyages v
             where (v.year is null or v.year between ${boundYear(f.from, "start")}
                                                 and ${boundYear(f.to, "end")})
               and (coalesce(array_length(${arr(f.convict)}, 1), 0) = 0
                    or exists (
                      select 1 from atlas_person_voyages pv
                       where pv.voyage_id = v.voyage_id
                         and pv.person_id = any(${arr(f.convict)})))
             order by v.departed_on nulls last, v.year nulls last
          `);
          return result.rows as Array<Record<string, unknown>>;
        });

        const unknown = new Set<string>();
        const voyages = rows.map((r) => {
          const names = String(r.route ?? "")
            .split(";")
            .map((piece) => piece.trim())
            .filter(Boolean);
          const stops = names.map((name) => {
            const port = findPort(name);
            if (!port) unknown.add(name);
            return {
              name,
              lat: port ? port.lat : null,
              lon: port ? port.lon : null,
            };
          });
          return {
            id: String(r.voyage_id),
            ship: r.ship === null ? null : String(r.ship),
            year: r.year === null ? null : Number(r.year),
            departedOn: r.departed_on ? String(r.departed_on).slice(0, 10) : null,
            stops,
          };
        });

        return c.json({ voyages, unknownPorts: [...unknown].sort() }, 200);
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/journey",
        tags: ["atlas"],
        summary: "One person's stops, in date order",
        /**
         * A journey is only a journey when it belongs to somebody.
         *
         * A convict moves between the places he was held and worked, so his
         * stops are convict places. A magistrate does not move that way: he
         * sits, and the record of where he sat is the police district. Asking
         * for a magistrate's places produces the scatter that made the map
         * unreadable -- the places belong to the convicts he sentenced, not to
         * him -- so the two are located by different columns here.
         *
         * With nothing, or more than one person, selected there is no journey
         * to draw and this returns none rather than a plausible-looking line
         * through several people's lives.
         */
        request: { query: facetQuery },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  subject: z.enum(["none", "convict", "magistrate"]),
                  steps: z.array(StepSchema),
                }),
              },
            },
            description: "Date-ordered stops for a single selected person.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const empty = { subject: "none" as const, steps: [] };
        if (!workspaceId) return c.json(empty, 200);

        const f = c.req.valid("query");
        const convict = f.convict.length === 1 && !f.magistrate.length ? f.convict[0] : null;
        const magistrate =
          f.magistrate.length === 1 && !f.convict.length ? f.magistrate[0] : null;
        if (!convict && !magistrate) return c.json(empty, 200);

        const lo = boundYear(f.from, "start");
        const hi = boundYear(f.to, "end");

        const rows = await withTenant(db, workspaceId, async (tx) => {
          const result = await tx.execute(sql`
            -- Neither side should rebuild the location clusters for each stop.
            with stops as materialized (
              select ${magistrate ? sql`e.district_code` : sql`e.place_code`} as code,
                     e.year, e.occurred_on
                from atlas_events e
               where e.workspace_id = ${workspaceId}
                 and e.year between ${lo} and ${hi}
                 and ${magistrate
                   ? sql`e.magistrate_ids && ${arr([magistrate])}`
                   : sql`e.convict_id = ${convict}`}
            ), locations as materialized (
              select code, name, kind, lat, lon, exact
                from atlas_places
               where workspace_id = ${workspaceId}
                 and kind = ${magistrate ? "district" : "place"}
                 and lat is not null and lon is not null
            )
            select p.code, p.name, p.kind, p.lat, p.lon, p.exact,
                   min(e.year) as year,
                   min(e.occurred_on) as occurred_on,
                   count(*) as events
              from stops e join locations p using (code)
             group by p.code, p.name, p.kind, p.lat, p.lon, p.exact
             order by min(coalesce(e.occurred_on, make_date(greatest(e.year, 1), 1, 1))),
                      min(e.year)
          `);
          return result.rows as Array<Record<string, unknown>>;
        });

        return c.json(
          {
            subject: (magistrate ? "magistrate" : "convict") as
              | "convict"
              | "magistrate",
            steps: rows.map((r) => ({
              code: String(r.code),
              name: r.name === null ? null : String(r.name),
              kind: (r.kind === "district" ? "district" : "place") as
                | "place"
                | "district",
              lat: Number(r.lat),
              lon: Number(r.lon),
              exact: Boolean(r.exact),
              year: Number(r.year),
              on: r.occurred_on ? String(r.occurred_on).slice(0, 10) : null,
              events: Number(r.events ?? 0),
            })),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/density",
        tags: ["atlas"],
        summary: "Events per year, for the time scrubber",
        // The scrubber answers to the selection like every other view. Without
        // this the histogram showed the whole corpus regardless of who was
        // selected, so following one magistrate left the shape of the record
        // unchanged -- which reads as "this person offended constantly for a
        // century" rather than "this is everyone".
        request: {
          query: facetQuery.extend({
            /**
             * How finely to count.
             *
             * Chosen by the client from the width of the window it is drawing,
             * because only the client knows how many pixels it has. Omitted
             * means the whole epoch by year, which is what the scrubber has
             * always shown.
             */
            bucket: z
              .enum(["decade", "year", "month", "week", "day"])
              .default("year"),
            /** The span to bucket, which is the zoom, not the selection. */
            spanFrom: z.coerce.string().optional(),
            spanTo: z.coerce.string().optional(),
          }),
        },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  /**
                   * One entry per bucket, empty ones present.
                   *
                   * `start` is the first day the bucket covers, which is what
                   * makes a bar and a handle share a coordinate system rather
                   * than agreeing by coincidence.
                   */
                  buckets: z.array(
                    z.object({ start: z.string(), events: z.number() }),
                  ),
                  bucket: z.enum(["decade", "year", "month", "week", "day"]),
                  from: z.string(),
                  to: z.string(),
                }),
              },
            },
            description: "Event counts by year.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        if (!workspaceId) {
          return c.json(
            { buckets: [], bucket: "year" as const,
              from: `${EPOCH_START}-01-01`, to: `${EPOCH_END}-12-31` },
            200,
          );
        }

        const f = c.req.valid("query");
        const bucket = f.bucket;
        // decade is a real Postgres truncation unit; the step is ten years.
        const unit = bucket;
        const step =
          bucket === "decade" ? "10 years"
          : bucket === "year" ? "1 year"
          : bucket === "month" ? "1 month"
          : bucket === "week" ? "1 week"
          : "1 day";
        const spanFrom = resolveBound(f.spanFrom ?? String(EPOCH_START), "start");
        const spanTo = resolveBound(f.spanTo ?? String(EPOCH_END), "end");

        const rows = await withTenant(db, workspaceId, async (tx) => {
          /**
           * A dense series over the drawn span, at the requested bucket.
           *
           * Dense because a sparse one puts the bars and the handles on
           * different coordinate systems: the bars laid out one column per
           * populated bucket while the handles ran on a true linear scale, and
           * the two drifted apart. Empty buckets make them agree by construction.
           *
           * The span is the zoom, not the selection -- the histogram is the
           * thing the selection is dragged across, so clipping it to the
           * selection would leave nothing outside the window to aim at.
           */
          const result = await tx.execute(sql`
            with span as (
              select generate_series(
                date_trunc(${unit}, ${spanFrom}::timestamp),
                ${spanTo}::timestamp,
                ${step}::interval
              )::date as start
            ), counted as (
              select date_trunc(${unit}, coalesce(
                       e.occurred_on,
                       -- A year-only record sits at the start of its year: it
                       -- is the only place the source puts it.
                       case when e.year between 1 and 9999
                            then make_date(e.year, 1, 1) end
                     ))::date as start,
                     count(*) as events
                from atlas_events e
                ${conditions({ ...f, from: undefined, to: undefined })}
               group by 1
            )
            select span.start, coalesce(counted.events, 0) as events
              from span
              left join counted on counted.start = span.start
             order by span.start
          `);
          return result.rows as Array<Record<string, unknown>>;
        });

        return c.json(
          {
            buckets: rows.map((r) => ({
              start: String(r.start).slice(0, 10),
              events: Number(r.events),
            })),
            bucket,
            from: spanFrom,
            to: spanTo,
          },
          200,
        );
      },
    );
}
