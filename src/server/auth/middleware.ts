import { createMiddleware } from "hono/factory";
import type { AuthVariables, Deps } from "../context";

/**
 * Reads the Better Auth session onto the context. Does not reject on its own,
 * so a route can be readable while signed out if that is ever wanted;
 * `requireUser` is what closes a route.
 *
 * It also lifts `activeOrganizationId` off the session. That value is the
 * tenant key, and it is treated as user input: `withTenant` scopes the query,
 * and row-level security is the backstop if this were ever wrong.
 */
export function withUser({ auth }: Deps) {
  return createMiddleware<{ Variables: AuthVariables }>(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    c.set("user", (session?.user as AuthVariables["user"]) ?? null);
    c.set(
      "workspaceId",
      (session?.session as { activeOrganizationId?: string } | undefined)
        ?.activeOrganizationId ?? null,
    );
    await next();
  });
}

export const requireUser = createMiddleware<{ Variables: AuthVariables }>(
  async (c, next) => {
    if (!c.get("user")) {
      return c.json(
        {
          error: {
            code: "unauthorised",
            message: "Sign in to read this. Access is by invitation.",
          },
        },
        401,
      );
    }
    await next();
  },
);

/** Routes that read dataset rows need a workspace, not just a session. */
export const requireWorkspace = createMiddleware<{ Variables: AuthVariables }>(
  async (c, next) => {
    if (!c.get("workspaceId")) {
      return c.json(
        {
          error: {
            code: "no_workspace",
            message: "Choose a workspace first.",
          },
        },
        400,
      );
    }
    await next();
  },
);
