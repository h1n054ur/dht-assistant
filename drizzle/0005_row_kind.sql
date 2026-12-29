-- What a row is. A record is several related files -- people, officials,
-- voyages, trials, offences -- and they share this table because they share
-- most of their shape. Written by hand: drizzle-kit needs a TTY to ask whether
-- a new column is a rename, and cannot get one here.
ALTER TABLE "dataset_rows" ADD COLUMN "kind" text DEFAULT 'event' NOT NULL;--> statement-breakpoint
CREATE INDEX "dataset_rows_kind_idx" ON "dataset_rows" ("workspace_id","kind");
