import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { sql, type SQL } from "drizzle-orm";
import type { Ctx, Deps } from "../context";
import { withTenant } from "../db";

/**
 * The index: every magistrate, convict, place and district, ordered by
 * whatever the reader wants to order by.
 *
 * The map answers "where and when" and the panel answers "what is in this
 * selection". Neither answers "who are the busiest magistrates", "who sat
 * across the most districts", or "which of these two men served longer" --
 * questions a historian asks before they know whose name to type.
 *
 * Each row links to its entity page.
 */

const RowSchema = z.object({
  id: z.string(),
  name: z.string(),
  detail: z.string().nullable(),
  events: z.number(),
  convicts: z.number(),
  places: z.number(),
  yearFrom: z.number().nullable(),
  yearTo: z.number().nullable(),
});

/**
 * Sort keys are an allow-list, never interpolated text.
 *
 * The column being ordered by has to reach the query as SQL rather than as a
 * parameter, so the only safe way to accept it from a caller is to map a
 * closed set of names onto expressions written here.
 */
const ORDERS = {
  name: sql`name asc`,
  events: sql`events desc nulls last`,
  convicts: sql`convicts desc nulls last`,
  places: sql`places desc nulls last`,
  earliest: sql`year_from asc nulls last`,
  latest: sql`year_to desc nulls last`,
  span: sql`(year_to - year_from) desc nulls last`,
} as const;

export function browseRoutes({ db }: Deps) {
  return new OpenAPIHono<Ctx>().openapi(
    createRoute({
      method: "get",
      path: "/browse",
      tags: ["browse"],
      summary: "Every entity of one kind, ordered and paged",
      request: {
        query: z.object({
          kind: z.enum(["magistrate", "convict", "place", "district"]),
          sort: z.enum(Object.keys(ORDERS) as [keyof typeof ORDERS]).default("events"),
          q: z.string().max(120).optional(),
          page: z.coerce.number().int().min(0).default(0),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      },
      responses: {
        200: {
          content: {
            "application/json": {
              schema: z.object({
                rows: z.array(RowSchema),
                total: z.number(),
                /** Entities of this kind that appear in no offence record. */
                silent: z.number(),
              }),
            },
          },
          description: "One page of the index.",
        },
      },
    }),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const { kind, sort, q, page, limit } = c.req.valid("query");
      if (!workspaceId) return c.json({ rows: [], total: 0, silent: 0 }, 200);

      const result = await withTenant(db, workspaceId, async (tx) => {
        // A name filter, when given. Trigram so it forgives spelling, like the
        // palette -- the two must not disagree about who exists.
        const named = (column: SQL) =>
          q && q.trim()
            ? sql`and (${column} % ${q.trim()} or ${column} ilike ${"%" + q.trim() + "%"})`
            : sql``;

        let base: SQL;
        if (kind === "magistrate") {
          base = sql`
            select m.id, m.name, m.detail,
                   coalesce(l.events, 0)   as events,
                   coalesce(l.convicts, 0) as convicts,
                   coalesce(l.districts, 0) as places,
                   l.year_from, l.year_to
              from (
                select person_id as id, name, position as detail
                  from atlas_officials
              ) m
              left join (
                select magistrate_person as person, count(*) as events,
                       count(distinct convict_id) as convicts,
                       count(distinct district_code) as districts,
                       min(year) as year_from, max(year) as year_to
                  from atlas_event_magistrates
                 where workspace_id = ${workspaceId}
                 group by 1
              ) l on l.person = m.id
             where true ${named(sql`m.name`)}
          `;
        } else if (kind === "convict") {
          base = sql`
            select c.person_id as id, c.name, c.detail,
                   coalesce(l.events, 0) as events,
                   1 as convicts,
                   coalesce(l.places, 0) as places,
                   l.year_from, l.year_to
              from atlas_people c
              left join (
                select convict_id, count(*) as events,
                       count(distinct place_code) as places,
                       min(year) as year_from, max(year) as year_to
                  from atlas_events
                 where workspace_id = ${workspaceId} and convict_id is not null
                 group by 1
              ) l on l.convict_id = c.person_id
             where true ${named(sql`c.name`)}
          `;
        } else {
          // Place and district differ only in which column locates an event.
          const at = kind === "district" ? sql`e.district_code` : sql`e.place_code`;
          base = sql`
            select p.code as id, coalesce(p.name, p.code) as name,
                   p.place_type as detail,
                   coalesce(l.events, 0) as events,
                   coalesce(l.convicts, 0) as convicts,
                   0 as places,
                   l.year_from, l.year_to
              from atlas_places p
              left join (
                select ${at} as code, count(*) as events,
                       count(distinct e.convict_id) as convicts,
                       min(e.year) as year_from, max(e.year) as year_to
                  from atlas_events e
                 where e.workspace_id = ${workspaceId}
                 group by 1
              ) l on l.code = p.code
             where p.workspace_id = ${workspaceId} and p.kind = ${kind}
               ${named(sql`coalesce(p.name, '')`)}
          `;
        }

        const rows = await tx.execute(sql`
          with everything as (${base})
          select * from everything
           order by ${ORDERS[sort]}
           limit ${limit} offset ${page * limit}
        `);

        // Two totals, because they answer different questions: how many match
        // the filter, and how many of those never appear in an offence. The
        // second makes entities with no events visible in the totals.
        const counts = await tx.execute(sql`
          with everything as (${base})
          select count(*) as total,
                 count(*) filter (where events = 0) as silent
            from everything
        `);
        const summary = (counts.rows as Array<Record<string, unknown>>)[0];

        return {
          rows: (rows.rows as Array<Record<string, unknown>>).map((r) => ({
            id: String(r.id),
            name: String(r.name ?? r.id),
            detail: r.detail === null ? null : String(r.detail),
            events: Number(r.events ?? 0),
            convicts: Number(r.convicts ?? 0),
            places: Number(r.places ?? 0),
            yearFrom: r.year_from === null ? null : Number(r.year_from),
            yearTo: r.year_to === null ? null : Number(r.year_to),
          })),
          total: Number(summary?.total ?? 0),
          silent: Number(summary?.silent ?? 0),
        };
      });

      return c.json(result, 200);
    },
  );
}
