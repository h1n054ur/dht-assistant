CREATE TABLE "dataset_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"dataset_id" uuid NOT NULL,
	"version" text NOT NULL,
	"source_filename" text,
	"source_sha256" text,
	"row_count" text,
	"notes" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dataset_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "datasets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"schema_meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "datasets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_dataset_id_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dataset_versions_workspace_dataset_idx" ON "dataset_versions" USING btree ("workspace_id","dataset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dataset_versions_dataset_sha_idx" ON "dataset_versions" USING btree ("dataset_id","source_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "datasets_workspace_slug_idx" ON "datasets" USING btree ("workspace_id","slug");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "dataset_versions" AS PERMISSIVE FOR ALL TO public USING ("dataset_versions"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), ''))) WITH CHECK ("dataset_versions"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "datasets" AS PERMISSIVE FOR ALL TO public USING ("datasets"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), ''))) WITH CHECK ("datasets"."workspace_id" = (select nullif(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
-- Hand-added: drizzle-kit cannot emit FORCE ROW LEVEL SECURITY yet
-- Without it the table owner bypasses every policy above,
-- silently and with no error raised.
ALTER TABLE "datasets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dataset_versions" FORCE ROW LEVEL SECURITY;
