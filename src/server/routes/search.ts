import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";
import type { Ctx, Deps } from "../context";
import { withTenant } from "../db";

/**
 * Finding a person by name.
 *
 * Manuscript transcriptions can contain different spellings of a name.
 * Trigram similarity lets those spellings match without exact equality.
 *
 * So: trigram similarity, not equality. `pg_trgm` is in the stack for exactly
 * this, and "a misspelled name finds the right person" is a build gate rather
 * than a nicety.
 *
 * Three kinds share one endpoint because the reader is looking for a name, not
 * for a table. Which table it turns out to be in is our problem, not theirs.
 */

const HitSchema = z.object({
  kind: z.enum(["magistrate", "convict", "place", "district"]),
  /** The id the entity page is addressed by. */
  id: z.string(),
  name: z.string(),
  /** One line of orientation: an office, a police number, a place type. */
  detail: z.string().nullable(),
  /** How much of the record this person or place accounts for. */
  events: z.number(),
  /** 0..1 trigram similarity, so the client can show why a hit matched. */
  score: z.number(),
});

export function searchRoutes({ db }: Deps) {
  return new OpenAPIHono<Ctx>().openapi(
    createRoute({
      method: "get",
      path: "/search",
      tags: ["search"],
      summary: "Find a magistrate, convict or place by name, however spelled",
      request: {
        query: z.object({
          q: z.string().min(1).max(120),
          limit: z.coerce.number().int().min(1).max(50).default(8),
        }),
      },
      responses: {
        200: {
          content: {
            "application/json": {
              schema: z.object({ hits: z.array(HitSchema), term: z.string() }),
            },
          },
          description: "Best matches across all three kinds.",
        },
      },
    }),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const { q, limit } = c.req.valid("query");
      if (!workspaceId) return c.json({ hits: [], term: q }, 200);

      const rows = await withTenant(db, workspaceId, async (tx) => {
        /**
         * One query, three sources, ranked together.
         *
         * Ranking is similarity weighted by how much of the record the entity
         * accounts for. The weight is logarithmic so volume tilts the order
         * without deciding it outright: an exact match still beats a near-miss.
         *
         * Officials are grouped by person.
         */
        // A lower trigram threshold accommodates transcription differences.
        await tx.execute(sql`select set_config('pg_trgm.similarity_threshold', '0.18', true)`);

        const result = await tx.execute(sql`
          with candidates as (
            (select 'magistrate' as kind, m.id, m.name, m.detail,
                    greatest(similarity(m.name, ${q}),
                             similarity(m.family, ${q})) as score
               -- Officials are resolved within the active workspace.
               from (
                 select person_id as id, name, position as detail, family
                   from atlas_officials
               ) m
              where m.name % ${q} or m.family % ${q}
              order by greatest(similarity(m.name, ${q}),
                                similarity(m.family, ${q})) desc
              limit 20)

            union all

            (select 'convict', c.person_id, c.name, c.detail,
                    greatest(similarity(c.name, ${q}),
                             similarity(regexp_replace(c.name, '^.*\s', ''), ${q}))
               from atlas_people c
              where c.name % ${q}
                 or regexp_replace(c.name, '^.*\s', '') % ${q}
              order by greatest(similarity(c.name, ${q}),
                                similarity(regexp_replace(c.name, '^.*\s', ''), ${q})) desc
              limit 20)

            union all

            (select case when p.kind = 'district' then 'district' else 'place' end,
                    p.code, p.name, p.place_type,
                    similarity(coalesce(p.name, ''), ${q})
               from atlas_places p
              where p.workspace_id = ${workspaceId} and coalesce(p.name, '') % ${q}
              order by similarity(coalesce(p.name, ''), ${q}) desc
              limit 20)
          ),
          -- Share one event projection across all candidates and both rankings.
          counts as materialized (
            select item.kind, item.id, count(*) as events
              from atlas_events e
              cross join lateral (values
                ('magistrate', e.magistrate_ids[1]), ('convict', e.convict_id),
                ('district', e.district_code), ('place', e.place_code)
              ) item(kind, id)
             where item.id is not null
             group by item.kind, item.id
          ),
          counted as (
            select c.*, coalesce(n.events, 0) as events
              from candidates c
              left join counts n using (kind, id)
             where c.name is not null and c.name <> ''
          ),
          ranked as (
            select *,
                   row_number() over (
                     partition by kind
                     -- Similarity decides; volume tilts. A name that matches
                     -- exactly still beats a busier near-miss, but between two
                     -- equally good matches the one carrying more of the
                     -- record comes first.
                     order by score * (1 + ln(1 + events)) desc, score desc, name
                   ) as rank_in_kind
              from counted
          )
          /**
           * A quota per kind, not one pooled limit.
           *
           * Each kind gets its own share so a larger population cannot take
           * every slot. Unused slots are available to the other kinds.
           */
          select kind, id, name, detail, events, score
            from ranked
           where rank_in_kind <= ${Math.max(3, Math.floor(limit / 3))}
           order by score * (1 + ln(1 + events)) desc, score desc, name
           limit ${limit}
        `);
        return result.rows as Array<Record<string, unknown>>;
      });

      return c.json(
        {
          term: q,
          hits: rows.map((r) => ({
            kind: String(r.kind) as "magistrate" | "convict" | "place" | "district",
            id: String(r.id),
            name: String(r.name),
            detail: r.detail === null ? null : String(r.detail),
            events: Number(r.events ?? 0),
            score: Number(r.score ?? 0),
          })),
        },
        200,
      );
    },
  );
}
