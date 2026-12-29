CREATE TABLE "dataset_row_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"version_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"column" text NOT NULL,
	"value" text,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dataset_row_errors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dataset_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"dataset_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"person_id" text,
	"person_name" text,
	"year" integer,
	"occurred_on" date,
	"place_name" text,
	"lat" double precision,
	"lon" double precision,
	"district_name" text,
	"official_name" text,
	"description" text,
	"source_ref" text,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dataset_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dataset_row_errors" ADD CONSTRAINT "dataset_row_errors_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_row_errors" ADD CONSTRAINT "dataset_row_errors_version_id_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_rows" ADD CONSTRAINT "dataset_rows_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_rows" ADD CONSTRAINT "dataset_rows_dataset_id_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_rows" ADD CONSTRAINT "dataset_rows_version_id_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dataset_row_errors_version_idx" ON "dataset_row_errors" USING btree ("workspace_id","version_id");--> statement-breakpoint
CREATE INDEX "dataset_rows_version_idx" ON "dataset_rows" USING btree ("workspace_id","version_id");--> statement-breakpoint
CREATE INDEX "dataset_rows_person_idx" ON "dataset_rows" USING btree ("workspace_id","person_id");--> statement-breakpoint
CREATE INDEX "dataset_rows_year_idx" ON "dataset_rows" USING btree ("workspace_id","year");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "dataset_row_errors" AS PERMISSIVE FOR ALL TO public USING ("dataset_row_errors"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), ''))) WITH CHECK ("dataset_row_errors"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "dataset_rows" AS PERMISSIVE FOR ALL TO public USING ("dataset_rows"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), ''))) WITH CHECK ("dataset_rows"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
-- Hand-added: drizzle-kit cannot emit FORCE ROW LEVEL SECURITY yet, and
-- without it the table owner bypasses the policy silently -- which is the
-- failure mode row-level security exists to prevent.
ALTER TABLE "dataset_rows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dataset_row_errors" FORCE ROW LEVEL SECURITY;
