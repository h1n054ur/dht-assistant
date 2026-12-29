-- `column` is reserved in SQL, so every raw query touching it must remember to
-- quote it and the one that forgets fails at runtime. Written by hand because
-- drizzle-kit cannot tell a rename from a drop-and-recreate without asking.
ALTER TABLE "dataset_row_errors" RENAME COLUMN "column" TO "column_name";
