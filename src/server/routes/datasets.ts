import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { Ctx, Deps } from "../context";
import { withTenant } from "../db";
import {
  applyMapping,
  FIELDS_FOR,
  KINDS,
  parseCsv,
  proposeKind,
  proposeMapping,
  type Kind,
  type Mapping,
} from "../lib/import";

/**
 * Datasets, uploaded from a browser.
 *
 * Files are versioned before import. A confirmed column mapping feeds the
 * atlas projection, while unmapped columns remain available in extra.
 */

/** Bound uploads to avoid filling the server's disk. */
const MAX_BYTES = 200 * 1024 * 1024;

const SummarySchema = z.object({
  datasetId: z.string(),
  versionId: z.string(),
  name: z.string(),
  filename: z.string(),
  sha256: z.string(),
  bytes: z.number(),
  rows: z.number(),
  columns: z.array(z.string()),
  /** True when this exact file was already uploaded, so nothing changed. */
  duplicate: z.boolean(),
  createdAt: z.string(),
});

/**
 * Columns and rows, counted without loading the file into memory twice.
 *
 * Written here rather than pulled in as a dependency because the need is
 * small and precise: quoted fields containing commas and newlines are normal
 * in these exports -- a magistrate's remarks run to several lines -- and a
 * naive split on "\n" reports the wrong row count.
 *
 * Headerless CSVs use numbered columns. A first row whose cells look like
 * field names is treated as a header.
 */
function inspectCsv(text: string) {
  const first: string[] = [];
  let cell = "";
  let quoted = false;
  let rows = 0;
  let headerDone = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ",") {
      if (!headerDone) first.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n") {
      if (!headerDone) { first.push(cell); headerDone = true; }
      cell = "";
      rows++;
      continue;
    }
    if (ch !== "\r") cell += ch;
  }
  // A final line with no trailing newline is still a row.
  if (cell.length > 0 || quoted) {
    if (!headerDone) first.push(cell);
    rows++;
  }

  // A header cell looks like a field name rather than a number or a date.
  const looksLikeHeader =
    first.length > 1 &&
    first.every((c) => /^[A-Za-z][A-Za-z0-9_ .()-]*$/.test(c.trim()) && c.trim() !== "");

  return {
    columns: looksLikeHeader
      ? first.map((c) => c.trim())
      : first.map((_, i) => `column ${i + 1}`),
    // Only subtract a header row when there was one.
    rows: looksLikeHeader ? Math.max(0, rows - 1) : rows,
    headerless: !looksLikeHeader,
  };
}

const slugify = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) ||
  "dataset";

export function datasetRoutes({ db, env }: Deps) {
  return new OpenAPIHono<Ctx>()
    .openapi(
      createRoute({
        method: "get",
        path: "/workspace/datasets",
        tags: ["datasets"],
        summary: "Datasets in this workspace, with their latest version",
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  datasets: z.array(
                    z.object({
                      id: z.string(),
                      name: z.string(),
                      slug: z.string(),
                      versions: z.number(),
                      rows: z.number().nullable(),
                      filename: z.string().nullable(),
                      updatedAt: z.string().nullable(),
                    }),
                  ),
                }),
              },
            },
            description: "What this workspace holds.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        if (!workspaceId) return c.json({ datasets: [] }, 200);

        const rows = await withTenant(db, workspaceId, async (tx) => {
          const result = await tx.execute(sql`
            select d.id, d.name, d.slug,
                   count(v.id) as versions,
                   (array_agg(v.row_count order by v.created_at desc))[1] as rows,
                   (array_agg(v.source_filename order by v.created_at desc))[1] as filename,
                   max(v.created_at) as updated_at
              from datasets d
              left join dataset_versions v on v.dataset_id = d.id
             where d.workspace_id = ${workspaceId}
             group by d.id, d.name, d.slug
             order by d.name
          `);
          return result.rows as Array<Record<string, unknown>>;
        });

        return c.json(
          {
            datasets: rows.map((r) => ({
              id: String(r.id),
              name: String(r.name),
              slug: String(r.slug),
              versions: Number(r.versions ?? 0),
              rows: r.rows === null ? null : Number(r.rows),
              filename: r.filename === null ? null : String(r.filename),
              updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
            })),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "post",
        path: "/workspace/datasets",
        tags: ["datasets"],
        summary: "Upload a dataset, or a newer version of one",
        request: {
          body: {
            content: {
              "multipart/form-data": {
                schema: z.object({
                  file: z.any(),
                  name: z.string().optional(),
                  notes: z.string().optional(),
                }),
              },
            },
          },
        },
        responses: {
          200: {
            content: { "application/json": { schema: SummarySchema } },
            description: "What was received, and what is in it.",
          },
          400: {
            content: {
              "application/json": {
                schema: z.object({ ok: z.boolean(), message: z.string() }),
              },
            },
            description: "Nothing usable was sent.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const userId = c.get("user")?.id ?? null;
        if (!workspaceId) {
          return c.json({ ok: false, message: "No active workspace." }, 400);
        }

        const body = await c.req.parseBody();
        const file = body.file;
        if (!(file instanceof File)) {
          return c.json({ ok: false, message: "No file was uploaded." }, 400);
        }
        if (file.size === 0) {
          return c.json({ ok: false, message: "That file is empty." }, 400);
        }
        if (file.size > MAX_BYTES) {
          return c.json(
            { ok: false, message: `That file is larger than ${MAX_BYTES / 1024 / 1024}MB.` },
            400,
          );
        }
        // xlsx is a zip of XML and needs a parser we do not carry. Said plainly
        // rather than accepted and silently mangled.
        if (!/\.csv$/i.test(file.name)) {
          return c.json(
            { ok: false, message: "Only CSV is supported. Export the sheet as CSV first." },
            400,
          );
        }

        const bytes = Buffer.from(await file.arrayBuffer());
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const shape = inspectCsv(bytes.toString("utf8"));
        const name = String(body.name ?? "").trim() || file.name.replace(/\.csv$/i, "");
        const slug = slugify(name);

        // Content-addressed: the same file uploaded twice occupies one copy,
        // and the unique index on (dataset_id, sha256) makes a re-upload a
        // no-op rather than a second identical version.
        const dir = join(env.UPLOADS_DIR, workspaceId);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, `${sha256}.csv`), bytes);

        const result = await withTenant(db, workspaceId, async (tx) => {
          const dataset = await tx.execute(sql`
            insert into datasets (workspace_id, name, slug, created_by, schema_meta)
            values (${workspaceId}, ${name}, ${slug}, ${userId},
                    ${JSON.stringify({
                      columns: shape.columns,
                      header: !shape.headerless,
                      kind: proposeKind(shape.columns, file.name),
                    })}::jsonb)
            on conflict (workspace_id, slug)
              do update set name = excluded.name,
                            -- Only a confirmed mapping outranks the new file's type guess.
                            schema_meta = datasets.schema_meta || case
                              when datasets.schema_meta ? 'mapping' then excluded.schema_meta - 'kind'
                              else excluded.schema_meta end,
                            updated_at = now()
            returning id
          `);
          const datasetId = String(
            (dataset.rows as Array<Record<string, unknown>>)[0]!.id,
          );

          const version = await tx.execute(sql`
            insert into dataset_versions
              (workspace_id, dataset_id, version, source_filename, source_sha256,
               row_count, notes, created_by)
            values (${workspaceId}, ${datasetId}::uuid,
                    to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS'), ${file.name}, ${sha256},
                    ${String(shape.rows)}, ${String(body.notes ?? "") || null}, ${userId})
            on conflict (dataset_id, source_sha256) do nothing
            returning id, created_at
          `);
          const inserted = (version.rows as Array<Record<string, unknown>>)[0];

          if (inserted) {
            return { datasetId, versionId: String(inserted.id),
                     createdAt: String(inserted.created_at), duplicate: false };
          }

          // Already had this exact file: return the version it already is.
          const existing = await tx.execute(sql`
            select id, created_at from dataset_versions
             where dataset_id = ${datasetId}::uuid and source_sha256 = ${sha256}
             limit 1
          `);
          const row = (existing.rows as Array<Record<string, unknown>>)[0]!;
          return { datasetId, versionId: String(row.id),
                   createdAt: String(row.created_at), duplicate: true };
        });

        return c.json(
          {
            datasetId: result.datasetId,
            versionId: result.versionId,
            name,
            filename: file.name,
            sha256,
            bytes: file.size,
            rows: shape.rows,
            columns: shape.columns,
            duplicate: result.duplicate,
            createdAt: new Date(result.createdAt).toISOString(),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/workspace/datasets/{id}/mapping",
        tags: ["datasets"],
        summary: "The columns in a dataset, and what they are mapped to",
        request: { params: z.object({ id: z.string().uuid() }) },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  columns: z.array(z.string()),
                  /** What the atlas can read, for the UI to offer. */
                  fields: z.array(z.string()),
                  /** What this file is; the reader can correct it. */
                  kind: z.enum(KINDS),
                  kinds: z.array(z.enum(KINDS)),
                  mapping: z.record(z.string(), z.string()),
                  /** True when nobody has confirmed it yet. */
                  proposed: z.boolean(),
                  sample: z.array(z.array(z.string())),
                }),
              },
            },
            description: "Columns, and the mapping saved or guessed.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const { id } = c.req.valid("param");
        const empty = {
          columns: [], fields: [...FIELDS_FOR.event], kind: "event" as Kind,
          kinds: [...KINDS], mapping: {}, proposed: true, sample: [],
        };
        if (!workspaceId) return c.json(empty, 200);

        const found = await withTenant(db, workspaceId, async (tx) => {
          const rows = await tx.execute(sql`
            select d.schema_meta, v.source_sha256
              from datasets d
              join dataset_versions v on v.dataset_id = d.id
             where d.workspace_id = ${workspaceId} and d.id = ${id}::uuid
             order by v.created_at desc
             limit 1
          `);
          return (rows.rows as Array<Record<string, unknown>>)[0] ?? null;
        });
        if (!found) return c.json(empty, 200);

        const text = await readFile(
          join(env.UPLOADS_DIR, workspaceId, `${String(found.source_sha256)}.csv`),
          "utf8",
        ).catch(() => "");
        const parsed = parseCsv(text);
        const meta = (found.schema_meta ?? {}) as {
          columns?: string[]; mapping?: Mapping; kind?: Kind;
        };
        const columns = meta.columns ?? (parsed[0] ?? []).map((_, i) => `column ${i + 1}`);
        const saved = meta.mapping;

        const kind = meta.kind ?? "event";
        return c.json(
          {
            columns,
            fields: [...FIELDS_FOR[kind]],
            kind,
            kinds: [...KINDS],
            // Guessed until somebody confirms it. Shown as a proposal so a
            // wrong guess is corrected rather than trusted.
            mapping: (saved ?? proposeMapping(columns)) as Record<string, string>,
            proposed: !saved,
            // Three rows, so a mapping can be checked against real values
            // rather than against column names alone.
            sample: parsed.slice(0, 3),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "post",
        path: "/workspace/datasets/{id}/import",
        tags: ["datasets"],
        summary: "Import the latest version against a mapping, quarantining bad cells",
        request: {
          params: z.object({ id: z.string().uuid() }),
          body: {
            content: {
              "application/json": {
                schema: z.object({
                  mapping: z.record(z.string(), z.string()),
                  kind: z.enum(KINDS).default("event"),
                }),
              },
            },
          },
        },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  imported: z.number(),
                  quarantined: z.number(),
                  /** Against the version before this one, when there is one. */
                  diff: z.object({
                    previousRows: z.number().nullable(),
                    added: z.number().nullable(),
                    removed: z.number().nullable(),
                  }),
                  errors: z.array(
                    z.object({
                      rowNumber: z.number(),
                      column: z.string(),
                      value: z.string().nullable(),
                      reason: z.string(),
                    }),
                  ),
                }),
              },
            },
            description: "What went in, what did not, and what changed.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const { id } = c.req.valid("param");
        const { mapping, kind } = c.req.valid("json");
        if (!workspaceId) {
          return c.json(
            { imported: 0, quarantined: 0, diff: { previousRows: null, added: null, removed: null }, errors: [] },
            200,
          );
        }

        const result = await withTenant(db, workspaceId, async (tx) => {
          // Wait for any other import before taking the snapshot that chooses
          // the latest version and replaces its rows.
          const dataset = await tx.execute(sql`
            select schema_meta from datasets
             where workspace_id = ${workspaceId} and id = ${id}::uuid
               for update
          `);
          if (!dataset.rows[0]) return null;

          const versions = await tx.execute(sql`
            select v.id, v.source_sha256
              from dataset_versions v
             where v.workspace_id = ${workspaceId} and v.dataset_id = ${id}::uuid
             order by v.created_at desc
             limit 2
          `);
          const rows = versions.rows as Array<Record<string, unknown>>;
          const latest = rows[0];
          const previous = rows[1];
          if (!latest) return null;

          const text = await readFile(
            join(env.UPLOADS_DIR, workspaceId, `${String(latest.source_sha256)}.csv`),
            "utf8",
          );
          const parsed = parseCsv(text);
          const meta = (dataset.rows[0].schema_meta ?? {}) as { columns?: string[]; header?: boolean };
          const columns = meta.columns ?? (parsed[0] ?? []).map((_, i) => `column ${i + 1}`);
          const hasHeader = meta.header ?? false;

          const outcome = applyMapping(parsed, columns, mapping as Mapping, hasHeader);

          // Re-importing a version replaces its rows rather than doubling them.
          await tx.execute(sql`
            delete from dataset_rows
             where workspace_id = ${workspaceId} and version_id = ${String(latest.id)}::uuid
          `);
          await tx.execute(sql`
            delete from dataset_row_errors
             where workspace_id = ${workspaceId} and version_id = ${String(latest.id)}::uuid
          `);

          // Batch inserts to stay within the driver's parameter limit.
          const BATCH = 500;
          for (let i = 0; i < outcome.rows.length; i += BATCH) {
            const slice = outcome.rows.slice(i, i + BATCH);
            const values = slice.map(
              (r) => sql`(${workspaceId}, ${id}::uuid, ${String(latest.id)}::uuid,
                          ${r.rowNumber}, ${kind}, ${r.personId}, ${r.personName}, ${r.year},
                          ${r.occurredOn}::date, ${r.placeName}, ${r.lat}, ${r.lon},
                          ${r.districtName}, ${r.officialName}, ${r.description},
                          ${r.sourceRef}, ${JSON.stringify(r.extra)}::jsonb)`,
            );
            await tx.execute(sql`
              insert into dataset_rows
                (workspace_id, dataset_id, version_id, row_number, kind, person_id,
                 person_name, year, occurred_on, place_name, lat, lon,
                 district_name, official_name, description, source_ref, extra)
              values ${sql.join(values, sql`, `)}
            `);
          }
          for (let i = 0; i < outcome.errors.length; i += BATCH) {
            const slice = outcome.errors.slice(i, i + BATCH);
            const values = slice.map(
              (e) => sql`(${workspaceId}, ${String(latest.id)}::uuid, ${e.rowNumber},
                          ${e.column}, ${e.value}, ${e.reason})`,
            );
            await tx.execute(sql`
              insert into dataset_row_errors
                (workspace_id, version_id, row_number, column_name, value, reason)
              values ${sql.join(values, sql`, `)}
            `);
          }

          // The mapping belongs to the dataset, so the next version imports
          // against it without being asked again.
          await tx.execute(sql`
            update datasets
               set schema_meta = coalesce(schema_meta, '{}'::jsonb)
                                 || ${JSON.stringify({ mapping, kind })}::jsonb,
                   updated_at = now()
             where workspace_id = ${workspaceId} and id = ${id}::uuid
          `);

          // The first map request follows this commit, before autovacuum may run.
          await tx.execute(sql`select atlas_analyze_import()`);

          let previousRows: number | null = null;
          if (previous) {
            const before = await tx.execute(sql`
              select count(*) as n from dataset_rows
               where workspace_id = ${workspaceId} and version_id = ${String(previous.id)}::uuid
            `);
            previousRows = Number(
              (before.rows as Array<Record<string, unknown>>)[0]?.n ?? 0,
            );
          }

          return {
            imported: outcome.rows.length,
            quarantined: outcome.errors.length,
            previousRows,
            // The first twenty are enough to see the shape of a problem; the
            // rest are in the error CSV.
            errors: outcome.errors.slice(0, 20),
          };
        });

        if (!result) {
          return c.json(
            { imported: 0, quarantined: 0, diff: { previousRows: null, added: null, removed: null }, errors: [] },
            200,
          );
        }

        const { previousRows, ...rest } = result;
        return c.json(
          {
            ...rest,
            diff: {
              previousRows,
              added: previousRows === null ? null : Math.max(0, rest.imported - previousRows),
              removed: previousRows === null ? null : Math.max(0, previousRows - rest.imported),
            },
          },
          200,
        );
      },
    )
    /**
     * The quarantined rows, as a file.
     *
     * A count of bad cells tells you there is a problem; this tells whoever
     * exported the file which cell, in which row, and why -- so the fix
     * happens in the source file. Not an OpenAPI route: it
     * returns text/csv, and the generated client would treat it as JSON.
     */
    .get("/workspace/datasets/:id/errors.csv", async (c) => {
      const workspaceId = c.get("workspaceId");
      const id = c.req.param("id");
      if (!workspaceId) return c.text("", 200);

      const rows = await withTenant(db, workspaceId, async (tx) => {
        const result = await tx.execute(sql`
          select e.row_number, e.column_name, e.value, e.reason,
                 v.source_filename
            from dataset_row_errors e
            join dataset_versions v on v.id = e.version_id
           where e.workspace_id = ${workspaceId} and v.dataset_id = ${id}::uuid
           order by e.row_number, e.column_name
        `);
        return result.rows as Array<Record<string, unknown>>;
      });

      // Quote everything: a reason contains a semicolon, a value may contain a
      // comma or a newline, and an error report that cannot be opened is not a
      // report.
      const cell = (v: unknown) =>
        `"${String(v ?? "").replace(/"/g, '""')}"`;
      const body = [
        ["file", "row", "column", "value", "reason"].join(","),
        ...rows.map((r) =>
          [r.source_filename, r.row_number, r.column_name, r.value, r.reason]
            .map(cell)
            .join(","),
        ),
      ].join("\n");

      return c.body(body, 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="import-errors.csv"`,
      });
    });
}
