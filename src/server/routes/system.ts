import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq, isNotNull } from "drizzle-orm";
import { account, user as userTable } from "../auth/schema";
import type { Ctx, Deps } from "../context";
import { pingDb } from "../db";
import { pingRedis } from "../redis";

const HealthSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  checks: z.object({ database: z.boolean(), cache: z.boolean() }),
  timestamp: z.string(),
});

const MeSchema = z.object({
  email: z.string(),
  name: z.string(),
  role: z.string().nullable(),
  /** False right after an invitation: they got in by link and set nothing. */
  hasPassword: z.boolean(),
  workspaceId: z.string().nullable(),
});

const OkSchema = z.object({ ok: z.boolean() });

/**
 * Health is the only route mounted outside the session guard: a probe should
 * not need credentials, and an unauthenticated 503 is how the tunnel learns to
 * stop sending traffic. It is its own factory so that mounting it publicly
 * cannot drag /me and /set-password out of the guard with it -- which is
 * exactly what happened when they shared one.
 */
export function healthRoutes({ db, redis }: Pick<Deps, "db" | "redis">) {
  return new OpenAPIHono<Ctx>()
    .openapi(
      createRoute({
        method: "get",
        path: "/health",
        tags: ["system"],
        summary: "Liveness, and whether the dependencies actually answer",
        responses: {
          200: {
            content: { "application/json": { schema: HealthSchema } },
            description: "Everything answered.",
          },
          503: {
            content: { "application/json": { schema: HealthSchema } },
            description: "Running, but a dependency is unreachable.",
          },
        },
      }),
      async (c) => {
        // A probe rather than a claim: a container that answers 200 while its
        // database is unreachable is worse than one that fails, because the
        // tunnel in front of it keeps sending traffic.
        const [database, cache] = await Promise.all([
          pingDb(db).catch(() => false),
          pingRedis(redis).catch(() => false),
        ]);
        const ok = database && cache;
        return c.json(
          {
            status: ok ? ("ok" as const) : ("degraded" as const),
            checks: { database, cache },
            timestamp: new Date().toISOString(),
          },
          ok ? 200 : 503,
        );
      },
    );
}

/** Everything here requires a session. */
export function systemRoutes(deps: Deps) {
  const { db, auth } = deps;

  return new OpenAPIHono<Ctx>()
    .openapi(
      createRoute({
        method: "get",
        path: "/me",
        tags: ["system"],
        summary: "The signed-in user, and whether they have set a password",
        responses: {
          200: {
            content: { "application/json": { schema: MeSchema } },
            description: "The current user.",
          },
        },
      }),
      async (c) => {
        const user = c.get("user");
        if (!user) {
          return c.json(
            {
              email: "",
              name: "",
              role: null,
              hasPassword: false,
              workspaceId: null,
            },
            200,
          );
        }

        // Role comes from the database, not the session. Sessions are cached in
        // Redis, so a role granted after someone signed in would not appear
        // until their session expired.
        const [row] = await db
          .select({ role: userTable.role })
          .from(userTable)
          .where(eq(userTable.id, user.id))
          .limit(1);

        // A magic-link-only user has no credential account, which is how the
        // app knows to offer setting a password.
        const credentials = await db
          .select({ id: account.id })
          .from(account)
          .where(
            and(
              eq(account.userId, user.id),
              eq(account.providerId, "credential"),
              isNotNull(account.password),
            ),
          )
          .limit(1);

        return c.json(
          {
            email: user.email,
            name: user.name,
            role: row?.role ?? null,
            hasPassword: credentials.length > 0,
            workspaceId: c.get("workspaceId"),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "post",
        path: "/set-password",
        tags: ["system"],
        summary: "Set a first password for a user who arrived by invitation",
        request: {
          body: {
            content: {
              "application/json": {
                schema: z.object({ newPassword: z.string().min(8).max(256) }),
              },
            },
          },
        },
        responses: {
          200: {
            content: { "application/json": { schema: OkSchema } },
            description: "The password was set.",
          },
          400: {
            content: { "application/json": { schema: OkSchema } },
            description: "Refused: this account already has a password.",
          },
        },
      }),
      /**
       * Better Auth's setPassword is serverOnly and works from the session
       * rather than a reset token, which is what an invited user has: they
       * arrived by link, are authenticated, and have no credential to prove.
       *
       * It refuses once a password exists, so this cannot overwrite one;
       * changing a password goes through changePassword and needs the old one.
       */
      async (c) => {
        const user = c.get("user");
        if (!user) return c.json({ ok: false }, 400);

        const existing = await db
          .select({ id: account.id })
          .from(account)
          .where(
            and(
              eq(account.userId, user.id),
              eq(account.providerId, "credential"),
              isNotNull(account.password),
            ),
          )
          .limit(1);
        if (existing.length > 0) return c.json({ ok: false }, 400);

        const { newPassword } = c.req.valid("json");
        await auth.api.setPassword({
          body: { newPassword },
          headers: c.req.raw.headers,
        });
        return c.json({ ok: true }, 200);
      },
    );
}
