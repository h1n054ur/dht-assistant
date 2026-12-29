import { sql } from "drizzle-orm";
import {
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "../auth/schema";

/**
 * Tenant-scoped tables.
 *
 * Every one carries `workspace_id` and a row-level security policy keyed on
 * `app.tenant_id`, which `withTenant()` sets with SET LOCAL for the life of one
 * transaction. Three properties matter and none of them is optional:
 *
 *  - The policy is written `NULLIF(current_setting('app.tenant_id', true), '')`
 *    so it FAILS CLOSED. No tenant context yields no rows, never every row.
 *  - `current_setting` sits inside a `(select ...)` so the planner caches it as
 *    an InitPlan rather than re-evaluating per row.
 *  - `workspace_id` LEADS every composite index, because the policy predicate
 *    only gets an index win if the filtered column is first.
 *
 * ENABLE alone still exempts the table owner, so the generated migration is
 * hand-amended with FORCE ROW LEVEL SECURITY. Never use `drizzle-kit push`
 * on these tables: it can emit DISABLE ROW LEVEL SECURITY.
 */
const tenantPolicy = (table: { workspaceId: unknown }) =>
  pgPolicy("tenant_isolation", {
    for: "all",
    to: "public",
    using: sql`${table.workspaceId as never} = (select nullif(current_setting('app.tenant_id', true), ''))`,
    withCheck: sql`${table.workspaceId as never} = (select nullif(current_setting('app.tenant_id', true), ''))`,
  });

/**
 * A dataset is a versioned collection of uploaded rows in a workspace.
 */
export const datasets = pgTable(
  "datasets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    /** Inferred columns and which have been promoted out of JSONB. */
    schemaMeta: jsonb("schema_meta").notNull().default({}),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("datasets_workspace_slug_idx").on(table.workspaceId, table.slug),
    tenantPolicy(table),
  ],
).enableRLS();

/**
 * Versions are immutable, and a dataset keeps a stable id across them, so saved
 * views and shared links survive a re-import.
 *
 * `sourceSha256` is what makes a re-upload of the identical file a no-op rather
 * than a redundant version.
 */
export const datasetVersions = pgTable(
  "dataset_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    datasetId: uuid("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    /** Monotonic per dataset; what a citation names. */
    version: text("version").notNull(),
    sourceFilename: text("source_filename"),
    sourceSha256: text("source_sha256"),
    rowCount: text("row_count"),
    notes: text("notes"),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("dataset_versions_workspace_dataset_idx").on(
      table.workspaceId,
      table.datasetId,
    ),
    uniqueIndex("dataset_versions_dataset_sha_idx").on(
      table.datasetId,
      table.sourceSha256,
    ),
    tenantPolicy(table),
  ],
).enableRLS();

/**
 * Rows from an uploaded dataset, mapped onto the shape the atlas reads.
 *
 * A dataset is not on the map until its columns have been mapped: a CSV of
 * unnamed columns is a file, and which one holds a date is not a thing to
 * guess. The mapping lives on `datasets.schemaMeta` because it belongs to the
 * dataset rather than to a version -- which is what lets a second export
 * import against the mapping the first one established.
 *
 * `extra` keeps every column that was not mapped. Discarding them would make
 * the import lossy, and a later mapping change could not recover what was
 * thrown away.
 */
export const datasetRows = pgTable(
  "dataset_rows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    datasetId: uuid("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => datasetVersions.id, { onDelete: "cascade" }),
    /** 1-based, as a person counts lines in the file they uploaded. */
    rowNumber: integer("row_number").notNull(),
    /**
     * What this row is.
     *
     * A real record is several related files, not one: people, the officials
     * who judged them, the voyages that brought them, the trials that sent
     * them, the offences they committed here. They share this table because
     * they share most of their shape -- a person, a place, a date -- and
     * splitting them into five tables would mean five of everything
     * downstream to say the same things.
     *
     * `event` is anything that happened somewhere on a date, which includes a
     * British trial as readily as a Tasmanian offence. `person` and `official`
     * carry attributes rather than occurrences, and feed atlas_people and
     * atlas_officials.
     */
    kind: text("kind").notNull().default("event"),
    personId: text("person_id"),
    personName: text("person_name"),
    /** Kept partial. A year-only record must not become 1 January. */
    year: integer("year"),
    occurredOn: date("occurred_on"),
    placeName: text("place_name"),
    lat: doublePrecision("lat"),
    lon: doublePrecision("lon"),
    districtName: text("district_name"),
    officialName: text("official_name"),
    description: text("description"),
    sourceRef: text("source_ref"),
    extra: jsonb("extra").notNull().default({}),
  },
  (table) => [
    index("dataset_rows_version_idx").on(table.workspaceId, table.versionId),
    index("dataset_rows_person_idx").on(table.workspaceId, table.personId),
    index("dataset_rows_year_idx").on(table.workspaceId, table.year),
    index("dataset_rows_kind_idx").on(table.workspaceId, table.kind),
    tenantPolicy(table),
  ],
).enableRLS();

/**
 * Rows that could not be imported, and why.
 *
 * A bad date should cost one row, not the file.
 * Every entry names the row, the column and the value, so
 * the error CSV can be taken back to whoever exported it.
 */
export const datasetRowErrors = pgTable(
  "dataset_row_errors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => datasetVersions.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    // `column_name`, not `column`: the latter is reserved in SQL, so every raw
    // query touching it has to remember to quote it, and the one that forgets
    // fails at runtime rather than at compile time.
    columnName: text("column_name").notNull(),
    value: text("value"),
    reason: text("reason").notNull(),
  },
  (table) => [
    index("dataset_row_errors_version_idx").on(table.workspaceId, table.versionId),
    tenantPolicy(table),
  ],
).enableRLS();
