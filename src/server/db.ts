import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import pg from "pg";

/**
 * Postgres access, tenant-scoped by construction.
 *
 * Row-level security has three ways to fail silently, and all three are guarded
 * here rather than left to discipline:
 *
 *  1. A table's OWNER bypasses RLS with no error raised. The pool authenticates
 *     as `app_runtime`, which owns nothing and carries NOBYPASSRLS; migrations
 *     use a separate URL.
 *  2. A bare `SET` leaks tenant context to whatever request the pooled backend
 *     serves next -- timing-dependent, and it never reproduces in single-user
 *     testing. Only `SET LOCAL` is safe, so every tenant query runs inside a
 *     transaction that sets it first.
 *  3. `drizzle-kit push` emits DISABLE ROW LEVEL SECURITY. We use generate +
 *     migrate with committed SQL instead.
 *
 * Route code must never import `pool` or `db` directly -- only `withTenant`.
 */
let pool: pg.Pool | undefined;

export function createPool(connectionString: string): pg.Pool {
  pool ??= new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  return pool;
}

export function createDb(connectionString: string) {
  return drizzle(createPool(connectionString));
}

export type Db = ReturnType<typeof createDb>;

/**
 * Run `fn` with the tenant context set for the life of one transaction.
 *
 * `set_config(..., true)` is `SET LOCAL`: it is scoped to this transaction on
 * this connection, so it cannot outlive the checkout. Policies read it through
 * `NULLIF(current_setting('app.tenant_id', true), '')`, which fails closed --
 * no context yields no rows, never every row.
 */
export async function withTenant<T>(
  db: Db,
  workspaceId: string,
  fn: (tx: Parameters<Parameters<Db["transaction"]>[0]>[0]) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    // With many distinct coordinates, compiling the spatial windows costs
    // more than executing them. Keep both settings local to this transaction.
    await tx.execute(sql`
      select set_config('app.tenant_id', ${workspaceId}, true), set_config('jit', 'off', true)
    `);
    return fn(tx);
  });
}

/** Liveness only -- deliberately not a query against a tenant table. */
export async function pingDb(db: Db): Promise<boolean> {
  const result = await db.execute(sql`select 1 as ok`);
  return result.rows.length === 1;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
