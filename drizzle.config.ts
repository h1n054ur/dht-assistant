import { defineConfig } from "drizzle-kit";

/**
 * Migrations run as the OWNER, never as the runtime role -- a table's owner
 * bypasses row-level security, so the two must not share a connection string.
 *
 * Use `generate` + `migrate` with committed SQL. Never `push`: it emits
 * DISABLE ROW LEVEL SECURITY without saying so.
 */
export default defineConfig({
  schema: ["./src/server/auth/schema.ts", "./src/server/db/schema.ts"],
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL ?? "",
  },
  strict: true,
  verbose: true,
});
