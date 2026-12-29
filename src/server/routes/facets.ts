import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { sql, type SQL } from "drizzle-orm";
import { districtList, facetList, resolveBound } from "../../shared/search";

/**
 * A JS array in a sql template is expanded by Drizzle into one parameter per
 * element -- any(($1, $2)) -- which Postgres rejects. sql.param binds it as a
 * single array parameter instead.
 */
const arr = (values: string[]) => sql`${sql.param(values)}::text[]`;
import type { Ctx, Deps } from "../context";
import { withTenant } from "../db";

/**
 * Faceted cross-filtering, encoded as elastic lists.
 *
 * Two numbers per value:
 *
 *   size       count under the current selection, relative to the largest
 *   unusualness  P(value | selection) / P(value | everything)
 *
 * The second is the analytical payload. It answers "what is distinctive about
 * this selection?" rather than "what is in it?" -- filter to one district and
 * the magistrates who are disproportionately that district's light up, rather
 * than the ones who are merely busy everywhere.
 *
 * Values that fall to zero are returned at zero rather than omitted. That is
 * what makes dead ends structurally impossible: a zero-count row is a
 * zero-size row, so it cannot be clicked, because it is not there to click.
 */

const FacetValue = z.object({
  key: z.string(),
  label: z.string(),
  count: z.number(),
  baseline: z.number(),
  /** Ratio of shares. 1 is unremarkable; above 1 is over-represented. */
  lift: z.number(),
});

const ListCounts = z.object({ districts: z.number(), magistrates: z.number(), convicts: z.number() });

const FacetsSchema = z.object({
  total: z.number(),
  selected: z.number(),
  totals: ListCounts,
  available: ListCounts,
  districts: z.array(FacetValue),
  magistrates: z.array(FacetValue),
  convicts: z.array(FacetValue),
  /** Magistrates named only by initials, with no identification. */
  unidentified: z.number(),
});

export const facetQuery = z.object({
  /**
   * The window, as a year, a month, or a full date.
   *
   * A string rather than a number so "1841-03-15" survives the query string.
   * Every existing link sends a bare year and still means the whole of it --
   * see resolveBound, which completes a start at the first day of the period
   * it names and an end at the last.
   */
  from: z.coerce.string().optional(),
  to: z.coerce.string().optional(),
  district: districtList,
  magistrate: facetList,
  convict: facetList,
  /** Include events whose magistrate is only an unresolved initial. */
  /**
   * Not z.coerce.boolean(): coercion follows JavaScript truthiness, so the
   * string "false" in a query string becomes true. The client only ever sends
   * this when it means true, but an API that reverses its own default when
   * handed the word "false" is a trap for anyone using it directly.
   */
  includeUnidentified: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) =>
      v === undefined ? undefined : typeof v === "boolean" ? v : v === "true" || v === "1",
    ),

  /**
   * Per-list filter text.
   *
   * Applied in the database rather than to the rows already sent: the lists
   * are capped, so filtering the loaded rows would quietly search only what
   * is already on screen. pg_trgm also matches misspellings.
   */
  qDistrict: z.string().max(64).optional(),
  qMagistrate: z.string().max(64).optional(),
  qConvict: z.string().max(64).optional(),
});

export type FacetFilters = z.infer<typeof facetQuery>;

/**
 * The WHERE clause for everything except the facet being counted.
 *
 * A facet must not constrain itself, or selecting one district would show that
 * district at 100% and every other at zero -- which reads as "there is nothing
 * else" rather than "you have chosen this one".
 */
/**
 * Whether an event falls in the window.
 *
 * Two clauses, because the record holds two kinds of date and they cannot be
 * compared the same way.
 *
 * A dated event is in the window when its date is. A **year-only** event is in
 * the window only when the window contains its *whole year* -- because saying
 * otherwise asserts a precision the source refused to give. An offence
 * recorded as "1841" is not evidence of anything in March, and a March window
 * that swept it in would be inventing the very precision the import was
 * careful not to invent.
 *
 * For a window of whole years the two clauses together give exactly what
 * `year between` gave, which is what keeps every existing link answering the
 * same way.
 */
export function withinWindow(f: FacetFilters): SQL {
  const from = resolveBound(f.from, "start");
  const to = resolveBound(f.to, "end");
  return sql`(
       (e.occurred_on is not null and e.occurred_on between ${from}::date and ${to}::date)
    or (e.occurred_on is null and e.year between 1 and 9999
        and make_date(e.year, 1, 1)   >= ${from}::date
        and make_date(e.year, 12, 31) <= ${to}::date)
  )`;
}

export function conditions(
  f: FacetFilters,
  except?: "district" | "magistrate" | "convict",
) {
  const parts: SQL[] = [];

  /**
   * Identification is NOT an event filter.
   *
   * An offence with an unreadable magistrate is still an offence at a place
   * and date.
   *
   * What the setting governs is whether an unresolved initial appears in the
   * magistrates list as though it were a person. Initials may refer to an
   * office instead. That test lives in the magistrate facet alone.
   */

  if (f.from !== undefined || f.to !== undefined) parts.push(withinWindow(f));
  if (f.district.length && except !== "district") {
    parts.push(sql`e.district_code = any(${arr(f.district)})`);
  }
  if (f.magistrate.length && except !== "magistrate") {
    parts.push(sql`e.magistrate_ids && ${arr(f.magistrate)}`);
  }
  if (f.convict.length && except !== "convict") {
    parts.push(sql`e.convict_id = any(${arr(f.convict)})`);
  }
  return parts.length
    ? sql`where ${sql.join(parts, sql` and `)}`
    : sql``;
}

// Count before limiting. The heading reflects the current selection unless
// the reader is searching this list, when it counts all matching labels.
// The list also offers alternatives, so its full size can exceed the heading.
function listRows(rows: SQL, chosen: string[], term?: string) {
  const q = term?.trim();
  const pinned = chosen.length ? sql`key = any(${arr(chosen)})` : sql`true`;
  return sql`
    select *, count(*) over () as available,
           count(*) filter (where ${q ? sql`true` : sql`count > 0 and ${pinned}`}) over () as matching
      from (${rows}) options
     ${q ? sql`where lower(label) like ${"%" + q.toLowerCase() + "%"} or label % ${q}` : sql``}
     order by ${chosen.length ? sql`(${pinned}) desc,` : sql``} count desc, baseline desc,
              ${q ? sql`similarity(label, ${q}) desc,` : sql``} key
  `;
}

function toValues(
  rows: Array<Record<string, unknown>>,
  selectedTotal: number,
  grandTotal: number,
) {
  return rows.map((r) => {
    const count = Number(r.count ?? 0);
    const baseline = Number(r.baseline ?? 0);
    const selectedShare = selectedTotal > 0 ? count / selectedTotal : 0;
    const baseShare = grandTotal > 0 ? baseline / grandTotal : 0;
    return {
      key: String(r.key),
      label: r.label === null || r.label === undefined ? String(r.key) : String(r.label),
      count,
      baseline,
      lift: baseShare > 0 ? selectedShare / baseShare : 0,
    };
  });
}

export function facetRoutes({ db }: Deps) {
  return new OpenAPIHono<Ctx>().openapi(
    createRoute({
      method: "get",
      path: "/atlas/facets",
      tags: ["atlas"],
      summary: "Entity lists with counts conditional on the current selection",
      request: { query: facetQuery },
      responses: {
        200: {
          content: { "application/json": { schema: FacetsSchema } },
          description: "Districts, magistrates and convicts.",
        },
      },
    }),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const empty = {
        total: 0, selected: 0, districts: [], magistrates: [],
        totals: { districts: 0, magistrates: 0, convicts: 0 },
        available: { districts: 0, magistrates: 0, convicts: 0 },
        convicts: [], unidentified: 0,
      };
      if (!workspaceId) return c.json(empty, 200);

      const f = c.req.valid("query");

      const data = await withTenant(db, workspaceId, async (tx) => {
        // Districts. Every known district appears, including at zero.
        const districts = listRows(sql`
          with sel as (
            select e.district_code as key, count(*) as count
              from events e ${conditions(f, "district")}
             group by 1
          ), base as (
            select district_code as key, min(btrim(district_name)) as label, count(*) as baseline
              from events where district_code is not null
             group by 1
          )
          select b.key, b.label, coalesce(s.count, 0) as count, b.baseline
            from base b left join sel s on s.key = b.key
        `, f.district, f.qDistrict);

        const magistrates = listRows(sql`
          with sel as (
            select magistrate as key, count(*) as count
              from events e, unnest(e.magistrate_ids) as magistrate
              ${conditions(f, "magistrate")}
             group by 1
          ), base as (
            select magistrate as key, count(*) as baseline
              from events e, unnest(e.magistrate_ids) as magistrate group by 1
          ), unresolved as (
            -- Initials that resolve to nobody, offered only when asked for.
            -- They may refer to offices rather than people. Prefix the keys
            -- to distinguish them from identified officials.
            select '?' || init as key, count(*) as count
              from events e, unnest(e.magistrate_initials) as init
             where ${f.includeUnidentified ? sql`true` : sql`false`}
               and coalesce(array_length(e.magistrate_ids, 1), 0) = 0
               and btrim(init) <> ''
             group by 1
          )
          select b.key,
                 coalesce(nullif(btrim(m.name), ''), b.key) as label,
                 coalesce(s.count, 0) as count,
                 b.baseline
            from base b
            left join sel s on s.key = b.key
            left join atlas_officials m on m.person_id = b.key
          union all
            select u.key,
                   substring(u.key from 2) || ' — unidentified' as label,
                   u.count, u.count as baseline
              from unresolved u
        `, f.magistrate, f.qMagistrate);

        // Resolve names through the same tenant-scoped view as search.
        const convicts = listRows(sql`
          with sel as (
            select e.convict_id as key, count(*) as count
              from events e ${conditions(f, "convict")}
             group by 1
          ), base as (
            select e.convict_id as key, count(*) as baseline
              from events e
             group by 1
          )
          select b.key,
                 coalesce(
                   nullif(btrim(c.name), ''),
                   b.key) as label,
                 coalesce(s.count, 0) as count, b.baseline
            from base b
            left join sel s on s.key = b.key
            left join atlas_people c on c.person_id = b.key
             where nullif(btrim(b.key), '') is not null
        `, f.convict, f.qConvict);

        // Share one set of resolved locations and one snapshot across all lists.
        const result = await tx.execute(sql`
          with events as materialized (select * from atlas_events)
          select
            (select count(*) from events) as grand,
            (select count(*) from events e ${conditions(f)}) as selected,
            (select count(*) from events e
              where coalesce(array_length(e.magistrate_ids, 1), 0) = 0
                and coalesce(array_length(e.magistrate_initials, 1), 0) > 0) as unidentified,
            (select json_agg(d) from (${districts}) d) as districts,
            (select json_agg(m) from (${magistrates} limit 300) m) as magistrates,
            (select json_agg(c) from (${convicts} limit 300) c) as convicts
        `);
        return result.rows[0]!;
      });

      const districts = (data.districts ?? []) as Array<Record<string, unknown>>;
      const magistrates = (data.magistrates ?? []) as Array<Record<string, unknown>>;
      const convicts = (data.convicts ?? []) as Array<Record<string, unknown>>;
      const grand = Number(data.grand);
      const selected = Number(data.selected);
      const counts = (field: "matching" | "available") => ({
        districts: Number(districts[0]?.[field] ?? 0),
        magistrates: Number(magistrates[0]?.[field] ?? 0),
        convicts: Number(convicts[0]?.[field] ?? 0),
      });

      return c.json(
        {
          total: grand,
          selected,
          totals: counts("matching"),
          available: counts("available"),
          unidentified: Number(data.unidentified),
          districts: toValues(districts, selected, grand),
          magistrates: toValues(magistrates, selected, grand),
          convicts: toValues(convicts, selected, grand),
        },
        200,
      );
    },
  );
}
