import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";
import { boundYear } from "../../shared/search";
import type { Ctx, Deps } from "../context";
import { withTenant } from "../db";
import { conditions, facetQuery } from "./facets";

/**
 * Drill-through, citation and export.
 *
 * All three use the panel's predicate so they describe the same selection.
 */

const RecordSchema = z.object({
  sourceId: z.string(),
  convictId: z.string().nullable(),
  convictName: z.string().nullable(),
  occurredOn: z.string().nullable(),
  year: z.number().nullable(),
  district: z.string().nullable(),
  place: z.string().nullable(),
  magistrates: z.array(z.string()),
  bench: z.string().nullable(),
  /** The archival document. Historians cite this, not the tool. */
  sourceRef: z.string().nullable(),
});

const pageQuery = facetQuery.extend({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

/**
 * Render the selection as prose.
 *
 * A citation names the question as well as the filter parameters.
 */
function describe(f: z.infer<typeof facetQuery>, labels: {
  districts: string[];
  magistrates: string[];
  convicts: string[];
}): string {
  const parts: string[] = [];
  if (labels.districts.length) {
    parts.push(`in ${labels.districts.join(" and ")}`);
  }
  if (labels.magistrates.length) {
    parts.push(`before ${labels.magistrates.join(" and ")}`);
  }
  if (labels.convicts.length) {
    parts.push(`concerning ${labels.convicts.join(" and ")}`);
  }
  const from = boundYear(f.from, "start");
  const to = boundYear(f.to, "end");
  if (from !== 1803 || to !== 1900) parts.push(`between ${from} and ${to}`);
  return parts.length ? `Offences ${parts.join(", ")}` : "All offences";
}

export function recordRoutes({ db }: Deps) {
  return new OpenAPIHono<Ctx>()
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/records",
        tags: ["atlas"],
        summary: "The records behind a number, through the panel's own filter",
        request: { query: pageQuery },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  total: z.number(),
                  records: z.array(RecordSchema),
                }),
              },
            },
            description: "Matching records.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        if (!workspaceId) return c.json({ total: 0, records: [] }, 200);
        const f = c.req.valid("query");
        const limit = f.limit ?? 50;
        const offset = f.offset ?? 0;

        const data = await withTenant(db, workspaceId, async (tx) => {
          const total = await tx.execute(
            sql`select count(*) as n from atlas_events e ${conditions(f)}`,
          );
          const rows = await tx.execute(sql`
            with page as materialized (
              select * from atlas_events e ${conditions(f)}
               order by e.occurred_on nulls last, e.source_id
               limit ${limit} offset ${offset}
            ), locations as materialized (
              select code, kind, name from atlas_places
            )
            select e.source_id, e.convict_id, e.occurred_on, e.year,
                   e.district_code, e.place_code,
                   coalesce(e.magistrate_ids, e.magistrate_initials) as magistrates,
                   e.bench, e.source_ref,
                   nullif(btrim(c.name), '') as convict_name,
                   d.name as district_name,
                   p.name as place_name
              from page e
              left join atlas_people c on c.person_id = e.convict_id
              left join locations d on d.code = e.district_code and d.kind = 'district'
              left join locations p on p.code = e.place_code and p.kind = 'place'
             order by e.occurred_on nulls last, e.source_id
          `);
          return {
            total: Number((total.rows[0] as { n: unknown })?.n ?? 0),
            rows: rows.rows as Array<Record<string, unknown>>,
          };
        });

        return c.json(
          {
            total: data.total,
            records: data.rows.map((r) => ({
              sourceId: String(r.source_id),
              convictId: r.convict_id ? String(r.convict_id) : null,
              convictName: r.convict_name ? String(r.convict_name) : null,
              occurredOn: r.occurred_on
                ? new Date(r.occurred_on as string).toISOString().slice(0, 10)
                : null,
              year: r.year === null ? null : Number(r.year),
              district: r.district_name ? String(r.district_name) : null,
              place: r.place_name ? String(r.place_name) : null,
              magistrates: Array.isArray(r.magistrates)
                ? (r.magistrates as string[])
                : [],
              bench: r.bench ? String(r.bench) : null,
              sourceRef: r.source_ref ? String(r.source_ref) : null,
            })),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/atlas/citation",
        tags: ["atlas"],
        summary: "The current view as a citable sentence",
        request: { query: facetQuery },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  sentence: z.string(),
                  citation: z.string(),
                  version: z.string().nullable(),
                  count: z.number(),
                }),
              },
            },
            description: "A citation naming the query, the version and the date.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const f = c.req.valid("query");
        if (!workspaceId) {
          return c.json({ sentence: "", citation: "", version: null, count: 0 }, 200);
        }

        const data = await withTenant(db, workspaceId, async (tx) => {
          const count = await tx.execute(
            sql`select count(*) as n from atlas_events e ${conditions(f)}`,
          );
          // Cite the current uploaded sources in this workspace.
          const version = await tx.execute(sql`
            select count(*) as sources,
                   to_char(max(v.created_at), 'FMDD Month YYYY') as ingested
              from dataset_versions v
              join atlas_current_versions cv on cv.version_id = v.id
          `);
          const names = async (table: string, keys: string[]) => {
            if (!keys.length) return [];
            const r = await tx.execute(sql`
              select name from atlas_places
               where kind = ${table} and code = any(${sql.param(keys)}::text[])
            `);
            return (r.rows as Array<{ name: string }>).map((x) => x.name);
          };
          return {
            count: Number((count.rows[0] as { n: unknown })?.n ?? 0),
            version: version.rows[0] as
              | { sources: string; ingested: string }
              | undefined,
            districts: await names("district", f.district),
          };
        });

        const sentence = describe(f, {
          districts: data.districts,
          magistrates: f.magistrate,
          convicts: f.convict,
        });
        const today = new Date().toISOString().slice(0, 10);
        const version = data.version?.ingested
          ? `${data.version.sources} sources, ingested ${data.version.ingested}`
          : null;

        return c.json(
          {
            sentence,
            count: data.count,
            version,
            citation:
              `DHT Atlas, workspace datasets` +
              (version ? ` (${version})` : "") +
              `. ${sentence}: ${data.count.toLocaleString("en-AU")} records. ` +
              `Consulted ${today}.`,
          },
          200,
        );
      },
    )
    /**
     * Export the filtered subset, not a bulk dump.
     *
     * Licence and provenance travel inside the file as comment lines rather
     * than sitting in a page footer: a CSV outlives the page it came from, and
     * the person who opens it in six months has only the file. Uploaded files
     * retain their source licences; this route does not assign a new one.
     */
    .get("/atlas/export.csv", async (c) => {
      const workspaceId = c.get("workspaceId");
      if (!workspaceId) return c.text("", 400);
      const parsed = facetQuery.safeParse({
        ...c.req.query(),
        district: c.req.queries("district"),
        magistrate: c.req.queries("magistrate"),
        convict: c.req.queries("convict"),
      });
      if (!parsed.success) return c.text("bad query", 400);
      const f = parsed.data;

      const rows = await withTenant(db, workspaceId, async (tx) => {
        const result = await tx.execute(sql`
          select e.source_id, e.convict_id,
                 nullif(btrim(c.name), '') as convict_name,
                 e.occurred_on, e.year, e.district_code, e.place_code,
                 array_to_string(coalesce(e.magistrate_ids, e.magistrate_initials), '; ') as magistrates,
                 array_to_string(e.magistrate_ids, '; ') as magistrate_ids,
                 e.bench, e.source_ref
            from atlas_events e
            left join atlas_people c on c.person_id = e.convict_id
            ${conditions(f)}
           order by e.occurred_on nulls last, e.source_id
           limit 50000
        `);
        return result.rows as Array<Record<string, unknown>>;
      });

      const cell = (v: unknown) => {
        const s = v === null || v === undefined ? "" : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const header = [
        "source_id", "convict_id", "convict_name", "occurred_on", "year",
        "district_code", "place_code", "magistrates", "magistrate_ids",
        "bench", "source_ref",
      ];
      const today = new Date().toISOString().slice(0, 10);
      const body = [
        `# DHT Atlas export, ${today}`,
        `# Source: current workspace datasets`,
        `# Licence: consult the uploaded sources`,
        `# Rows are the filtered selection, not the whole dataset.`,
        `# Query: ${c.req.url.split("?")[1] ?? "(no filters)"}`,
        header.join(","),
        ...rows.map((r) => header.map((h) => cell(r[h])).join(",")),
      ].join("\n");

      return c.body(body, 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="dht-atlas-${today}.csv"`,
      });
    });
}
