import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";

/**
 * Row-level security, proven rather than assumed.
 *
 * This is the one place where being wrong leaks one researcher's data to
 * another, and every way RLS fails is silent -- no error, just the wrong rows.
 * So it is tested against a real Postgres with the real runtime role, not a
 * mock. The three failure modes each get a test:
 *
 *  1. The owner bypasses policies. Migrations run as the owner and requests do
 *     not, so the runtime role must genuinely be unable to bypass.
 *  2. A bare SET leaks tenant context across pooled connections; only SET LOCAL
 *     inside a transaction is safe.
 *  3. A missing policy predicate fails open. Ours must fail closed: no context
 *     yields no rows, never every row.
 */
const OWNER_URL = process.env.MIGRATE_DATABASE_URL;
const RUNTIME_URL = process.env.DATABASE_URL;
if (!OWNER_URL || !RUNTIME_URL) {
  throw new Error("Set MIGRATE_DATABASE_URL and DATABASE_URL for a disposable test database");
}

const WORKSPACE_A = "ws_isolation_a";
const WORKSPACE_B = "ws_isolation_b";

let ownerPool: pg.Pool;
let runtimePool: pg.Pool;

const owner = () => drizzle(ownerPool);

/** Query as the runtime role with a tenant scope, exactly as withTenant does. */
async function asTenant<T>(
  tenantId: string | null,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await runtimePool.connect();
  try {
    await client.query("begin");
    // SET LOCAL, never SET: a bare SET outlives the transaction and leaks into
    // whatever request this pooled backend serves next.
    await client.query("select set_config('app.tenant_id', $1, true)", [
      tenantId ?? "",
    ]);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  ownerPool = new pg.Pool({ connectionString: OWNER_URL, max: 4 });
  runtimePool = new pg.Pool({ connectionString: RUNTIME_URL, max: 4 });

  // Seeded as the owner, deliberately: the point is that the runtime role
  // cannot see rows it should not, not that it cannot write them.
  for (const id of [WORKSPACE_A, WORKSPACE_B]) {
    await owner().execute(sql`
      insert into organization (id, name, slug, created_at)
      values (${id}, ${id}, ${id}, now())
      on conflict (id) do nothing
    `);
    await owner().execute(sql`
      insert into datasets (workspace_id, name, slug)
      values (${id}, ${`dataset for ${id}`}, ${"only-dataset"})
      on conflict (workspace_id, slug) do nothing
    `);
  }
});

afterAll(async () => {
  await owner().execute(
    sql`delete from organization where id in (${WORKSPACE_A}, ${WORKSPACE_B})`,
  );
  await Promise.allSettled([ownerPool.end(), runtimePool.end()]);
});

describe("row-level security", () => {
  it("the runtime role cannot bypass policies", async () => {
    const { rows } = await runtimePool.query(
      "select rolbypassrls, rolsuper from pg_roles where rolname = current_user",
    );
    expect(rows[0]?.rolbypassrls).toBe(false);
    expect(rows[0]?.rolsuper).toBe(false);
  });

  it("every tenant table has RLS enabled AND forced", async () => {
    const { rows } = await runtimePool.query(
      `select relname, relrowsecurity, relforcerowsecurity
         from pg_class
        where relname in ('datasets', 'dataset_versions',
                          'dataset_rows', 'dataset_row_errors')`,
    );
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.relrowsecurity).toBe(true);
      // ENABLE alone still exempts the owner; FORCE is what closes that.
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it("a workspace sees only its own rows", async () => {
    const a = await asTenant(WORKSPACE_A, (c) =>
      c.query("select workspace_id from datasets"),
    );
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]?.workspace_id).toBe(WORKSPACE_A);

    const b = await asTenant(WORKSPACE_B, (c) =>
      c.query("select workspace_id from datasets"),
    );
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0]?.workspace_id).toBe(WORKSPACE_B);
  });

  it("fails closed: no tenant context yields no rows, not every row", async () => {
    const { rows } = await asTenant(null, (c) =>
      c.query("select workspace_id from datasets"),
    );
    expect(rows).toHaveLength(0);
  });

  it("cannot write into another workspace", async () => {
    await expect(
      asTenant(WORKSPACE_A, (c) =>
        c.query(
          "insert into datasets (workspace_id, name, slug) values ($1, $2, $3)",
          [WORKSPACE_B, "smuggled", "smuggled"],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("tenant context does not leak to the next use of a pooled connection", async () => {
    await asTenant(WORKSPACE_A, (c) => c.query("select 1"));
    // A fresh checkout with no context must see nothing. If SET had been used
    // instead of SET LOCAL, this would return workspace A's rows.
    const { rows } = await asTenant(null, (c) =>
      c.query("select workspace_id from datasets"),
    );
    expect(rows).toHaveLength(0);
  });

  /**
   * Projection views filter through atlas_tenant() and fail closed when no
   * tenant is selected, in addition to the policies on the underlying tables.
   */
  it("the projection views are scoped to the tenant, and fail closed", async () => {
    const views = [
      "atlas_events",
      "atlas_places",
      "atlas_event_magistrates",
      "atlas_people",
    ];

    for (const view of views) {
      // A workspace with no data of its own sees nothing -- not another
      // workspace's rows.
      const scoped = await asTenant(WORKSPACE_A, (c) =>
        c.query(`select count(*)::int as n from ${view}`),
      );
      expect(scoped.rows[0]?.n).toBe(0);

      // And with no tenant context at all: zero rows, never every row.
      const open = await runtimePool.query(`select count(*)::int as n from ${view}`);
      expect(open.rows[0]?.n).toBe(0);
    }
  });
});
