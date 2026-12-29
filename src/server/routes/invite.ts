import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { user as userTable } from "../auth/schema";
import type { Ctx, Deps } from "../context";

/**
 * Inviting someone, done server side.
 *
 * The client used to call createUser and then the public magic-link endpoint,
 * which fails silently for an admin: Turnstile guards /sign-in/magic-link, the
 * admin screen has no widget, and the captcha plugin is an onRequest hook that
 * rejects the call before any email is sent. The user appeared, the invitation
 * did not, and nothing said why.
 *
 * Calling Better Auth's server API instead skips that hook, which is correct
 * rather than a loophole: an administrator creating an account is not a
 * stranger asking for a sign-in link, and the bot check exists for the
 * stranger. This route is guarded by the admin role instead.
 */
const InviteBody = z.object({
  email: z.email(),
  name: z.string().min(1).max(120),
  role: z.enum(["user", "admin"]).default("user"),
});

const InviteResult = z.object({
  ok: z.boolean(),
  /** True when the row already existed and only the link was re-sent. */
  existed: z.boolean(),
  message: z.string().nullable(),
});

export function inviteRoutes({ db, auth }: Deps) {
  return new OpenAPIHono<Ctx>().openapi(
    createRoute({
      method: "post",
      path: "/invite",
      tags: ["admin"],
      summary: "Create a user if needed and email them a sign-in link",
      request: {
        body: { content: { "application/json": { schema: InviteBody } } },
      },
      responses: {
        200: {
          content: { "application/json": { schema: InviteResult } },
          description: "The invitation was sent.",
        },
        403: {
          content: { "application/json": { schema: InviteResult } },
          description: "Not an administrator.",
        },
        500: {
          content: { "application/json": { schema: InviteResult } },
          description: "The user exists but the email could not be sent.",
        },
      },
    }),
    async (c) => {
      const current = c.get("user");
      if (!current) {
        return c.json(
          { ok: false, existed: false, message: "Sign in first." },
          403,
        );
      }

      // Role from the database, not the session: a cached session can predate
      // a role being granted.
      const [me] = await db
        .select({ role: userTable.role })
        .from(userTable)
        .where(eq(userTable.id, current.id))
        .limit(1);
      if (me?.role !== "admin") {
        return c.json(
          { ok: false, existed: false, message: "Administrators only." },
          403,
        );
      }

      const { email, name, role } = c.req.valid("json");

      const [existing] = await db
        .select({ id: userTable.id })
        .from(userTable)
        .where(eq(userTable.email, email))
        .limit(1);

      if (!existing) {
        try {
          await auth.api.createUser({
            body: {
              email,
              name,
              // Never shown to anyone: the row has to exist before a link can
              // be issued for it, and the invitee sets their own password.
              password: crypto.randomUUID() + crypto.randomUUID(),
              role,
            },
            headers: c.req.raw.headers,
          });
        } catch (error) {
          return c.json(
            {
              ok: false,
              existed: false,
              message:
                error instanceof Error
                  ? error.message
                  : "Could not create user.",
            },
            500,
          );
        }
      }

      try {
        await auth.api.signInMagicLink({
          body: { email, callbackURL: "/welcome" },
          headers: c.req.raw.headers,
        });
      } catch (error) {
        return c.json(
          {
            ok: false,
            existed: Boolean(existing),
            message:
              error instanceof Error
                ? `User is ready, but the email failed: ${error.message}`
                : "User is ready, but the email failed to send.",
          },
          500,
        );
      }

      return c.json({ ok: true, existed: Boolean(existing), message: null }, 200);
    },
  );
}
