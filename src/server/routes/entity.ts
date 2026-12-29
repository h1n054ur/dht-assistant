import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";
import type { Ctx, Deps } from "../context";
import { withTenant } from "../db";

/**
 * One page per person, per place.
 *
 * Everything here is counted over the whole record rather than the current
 * selection. A person's life does not change because you dragged a year
 * handle, and a page that answered to the scrubber would say something
 * different every time it was linked to.
 */

const PeerSchema = z.object({
  id: z.string(),
  name: z.string(),
  events: z.number(),
  yearFrom: z.number().nullable(),
  yearTo: z.number().nullable(),
  /** Districts they shared, for the same-district reading. */
  where: z.string().nullable(),
});

const StintSchema = z.object({
  code: z.string(),
  name: z.string(),
  events: z.number(),
  yearFrom: z.number().nullable(),
  yearTo: z.number().nullable(),
});

const EntitySchema = z.object({
  kind: z.enum(["magistrate", "convict", "place", "district"]),
  id: z.string(),
  name: z.string(),
  subtitle: z.string().nullable(),
  /** Facts specific to the kind, already formatted as label/value pairs. */
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  events: z.number(),
  convicts: z.number(),
  yearFrom: z.number().nullable(),
  yearTo: z.number().nullable(),
  /** Where they worked or where they were, largest first. */
  stints: z.array(StintSchema),
  /** Sat in the same district in overlapping years. */
  coDistrict: z.array(PeerSchema),
  /** For a convict: the magistrates who heard them. For a place: same. */
  counterparts: z.array(PeerSchema),
});

export function entityRoutes({ db }: Deps) {
  return new OpenAPIHono<Ctx>().openapi(
    createRoute({
      method: "get",
      path: "/entity/{kind}/{id}",
      tags: ["entity"],
      summary: "Everything known about one magistrate, convict or place",
      request: {
        params: z.object({
          kind: z.enum(["magistrate", "convict", "place", "district"]),
          id: z.string().min(1).max(64),
        }),
      },
      responses: {
        200: {
          content: {
            "application/json": {
              schema: z.object({ entity: EntitySchema.nullable() }),
            },
          },
          description: "The entity, or null when the id names nothing.",
        },
      },
    }),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const { kind, id } = c.req.valid("param");
      if (!workspaceId) return c.json({ entity: null }, 200);

      const entity = await withTenant(db, workspaceId, async (tx) => {
        const rows = async (query: ReturnType<typeof sql>) =>
          (await tx.execute(query)).rows as Array<Record<string, unknown>>;

        const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
        const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

        if (kind === "magistrate") {
          // atlas_officials, so an uploaded dataset's officials get pages too.
          const [who] = await rows(sql`
            select person_id as id, name, position, jurisdiction, nature,
                   appointed, initials, source, remarks
              from atlas_officials
             where person_id = ${id}
             limit 1
          `);
          if (!who) return null;

          const [load] = await rows(sql`
            select count(*) as events, count(distinct convict_id) as convicts,
                   min(year) as year_from, max(year) as year_to
              from atlas_event_magistrates
             where workspace_id = ${workspaceId} and magistrate_person = ${id}
          `);

          const stints = await rows(sql`
            select em.district_code as code,
                   coalesce(nullif(p.name, ''), em.district_code) as name,
                   count(*) as events, min(em.year) as year_from, max(em.year) as year_to
              from atlas_event_magistrates em
              left join atlas_places p
                on p.workspace_id = em.workspace_id and p.kind = 'district'
               and p.code = em.district_code
             where em.workspace_id = ${workspaceId} and em.magistrate_person = ${id}
               and em.district_code is not null
             group by 1, 2 order by count(*) desc
          `);

          const coDistrict = await rows(sql`
            with mine as (
              select district_code, min(year) y0, max(year) y1
                from atlas_event_magistrates
               where workspace_id = ${workspaceId} and magistrate_person = ${id}
                 and district_code is not null
               group by 1
            )
            select b.magistrate_person as id,
                   coalesce(max(m.name), b.magistrate_person) as name,
                   count(*) as events, min(b.year) as year_from, max(b.year) as year_to,
                   string_agg(distinct coalesce(nullif(p.name, ''), b.district_code), ', ') as where_
              from mine t
              join atlas_event_magistrates b
                on b.workspace_id = ${workspaceId}
               and b.district_code = t.district_code
               and b.year between t.y0 and t.y1
               and b.magistrate_person <> ${id}
              left join atlas_places p
                on p.workspace_id = b.workspace_id and p.kind = 'district'
               and p.code = b.district_code
              left join atlas_officials m on m.person_id = b.magistrate_person
             group by 1 order by count(*) desc limit 12
          `);

          const facts = [
            ["Position", str(who.position)],
            ["Jurisdiction", str(who.jurisdiction)],
            ["Appointed", str(who.appointed)],
            ["Confirmation", str(who.nature)],
            ["Initials in the record", str(who.initials)],
            ["Source", str(who.source)],
            ["Remarks", str(who.remarks)],
          ].filter(([, v]) => v) as Array<[string, string]>;

          const peer = (r: Record<string, unknown>) => ({
            id: String(r.id),
            name: String(r.name),
            events: Number(r.events),
            yearFrom: num(r.year_from),
            yearTo: num(r.year_to),
            where: str(r.where_),
          });

          return {
            kind: "magistrate" as const,
            id,
            name: String(who.name || id),
            subtitle: str(who.position),
            facts: facts.map(([label, value]) => ({ label, value })),
            events: Number(load?.events ?? 0),
            convicts: Number(load?.convicts ?? 0),
            yearFrom: num(load?.year_from),
            yearTo: num(load?.year_to),
            stints: stints.map((r) => ({
              code: String(r.code), name: String(r.name), events: Number(r.events),
              yearFrom: num(r.year_from), yearTo: num(r.year_to),
            })),
            coDistrict: coDistrict.map(peer),
            counterparts: [],
          };
        }

        if (kind === "convict") {
          const [who] = await rows(sql`
            select p.person_id as id, p.name, p.detail
              from atlas_people p
             where p.person_id = ${id}
             limit 1
          `);
          if (!who) return null;

          const [load] = await rows(sql`
            select count(*) as events, min(year) as year_from, max(year) as year_to
              from atlas_events
             where workspace_id = ${workspaceId} and convict_id = ${id}
          `);

          // Where he was, in date order -- the same shape as the map's journey.
          const stints = await rows(sql`
            select coalesce(e.place_code, e.district_code) as code,
                   coalesce(nullif(p.name, ''), nullif(e.district_name, ''),
                            e.place_code, e.district_code, 'not recorded') as name,
                   count(*) as events, min(e.year) as year_from, max(e.year) as year_to
              from atlas_events e
              left join atlas_places p
                on p.workspace_id = e.workspace_id and p.code = e.place_code
               and p.kind = 'place'
             where e.workspace_id = ${workspaceId} and e.convict_id = ${id}
             group by 1, 2 order by min(e.year) nulls last, count(*) desc
          `);

          // Who heard him. The interlink back to the magistrate pages.
          const counterparts = await rows(sql`
            select em.magistrate_person as id,
                   coalesce(max(m.name), em.magistrate_person) as name,
                   count(*) as events, min(em.year) as year_from, max(em.year) as year_to,
                   null::text as where_
              from atlas_event_magistrates em
              left join atlas_officials m on m.person_id = em.magistrate_person
             where em.workspace_id = ${workspaceId} and em.convict_id = ${id}
             group by 1 order by count(*) desc limit 12
          `);

          const facts = [
            ["Detail", str(who.detail)],
            ["Person id", id],
          ].filter(([, v]) => v) as Array<[string, string]>;

          return {
            kind: "convict" as const,
            id,
            name: String(who.name || id),
            subtitle: null,
            facts: facts.map(([label, value]) => ({ label, value })),
            events: Number(load?.events ?? 0),
            convicts: 1,
            yearFrom: num(load?.year_from),
            yearTo: num(load?.year_to),
            stints: stints.map((r) => ({
              code: String(r.code ?? ""), name: String(r.name), events: Number(r.events),
              yearFrom: num(r.year_from), yearTo: num(r.year_to),
            })),
            coDistrict: [],
            counterparts: counterparts.map((r) => ({
              id: String(r.id), name: String(r.name), events: Number(r.events),
              yearFrom: num(r.year_from), yearTo: num(r.year_to), where: null,
            })),
          };
        }

        // Place or district.
        const [who] = await rows(sql`
          select code, name, kind, place_type, lat, lon, exact, year_from, year_to,
                 accuracy, derived_from
            from atlas_places
           where workspace_id = ${workspaceId} and code = ${id} and kind = ${kind}
           limit 1
        `);
        if (!who) return null;

        const at = kind === "district" ? sql`e.district_code` : sql`e.place_code`;
        const [load] = await rows(sql`
          select count(*) as events, count(distinct e.convict_id) as convicts,
                 min(e.year) as year_from, max(e.year) as year_to
            from atlas_events e
           where e.workspace_id = ${workspaceId} and ${at} = ${id}
        `);

        const counterparts = await rows(sql`
          select em.magistrate_person as id,
                 coalesce(max(m.name), em.magistrate_person) as name,
                 count(*) as events, min(em.year) as year_from, max(em.year) as year_to,
                 null::text as where_
            from atlas_event_magistrates em
            left join atlas_officials m on m.person_id = em.magistrate_person
           where em.workspace_id = ${workspaceId}
             and ${kind === "district" ? sql`em.district_code = ${id}` : sql`em.source_id in (
                   select source_id from atlas_events
                    where workspace_id = ${workspaceId} and place_code = ${id})`}
           group by 1 order by count(*) desc limit 12
        `);

        const facts = [
          ["Type", str(who.place_type)],
          ["Position", who.lat === null ? "Unknown" : who.exact ? "Surveyed" :
            `Estimated from ${who.derived_from ?? "its"} member places`],
          ["Accuracy", who.lat === null ? null : str(who.accuracy)],
          ["In use", who.year_from ? `${who.year_from}–${who.year_to ?? ""}` : null],
          ["Coordinates", who.lat === null ? null : `${Number(who.lat).toFixed(4)}, ${Number(who.lon).toFixed(4)}`],
        ].filter(([, v]) => v) as Array<[string, string]>;

        return {
          kind: kind as "place" | "district",
          id,
          name: String(who.name || id),
          subtitle: str(who.place_type),
          facts: facts.map(([label, value]) => ({ label, value })),
          events: Number(load?.events ?? 0),
          convicts: Number(load?.convicts ?? 0),
          yearFrom: num(load?.year_from),
          yearTo: num(load?.year_to),
          stints: [],
          coDistrict: [],
          counterparts: counterparts.map((r) => ({
            id: String(r.id), name: String(r.name), events: Number(r.events),
            yearFrom: num(r.year_from), yearTo: num(r.year_to), where: null,
          })),
        };
      });

      return c.json({ entity }, 200);
    },
  );
}
