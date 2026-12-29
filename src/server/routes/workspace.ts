import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq, ne, sql } from "drizzle-orm";
import { member, user } from "../auth/schema";
import type { Ctx, Deps } from "../context";

/**
 * Workspace membership.
 *
 * Member records are created and removed through Better Auth's organization
 * plugin rather than by writing the table directly, for the same reason the
 * rest of auth goes through it: one implementation of a thing, not two that
 * can disagree about roles or invalidate different caches.
 *
 * Candidates include people who have been invited but have not signed in yet.
 *
 * Requiring a verified address here was a deadlock: inviting somebody creates
 * their account unverified, so the person you just invited to a workspace was
 * the one person you could not add to it.
 *
 * It is also the wrong guard. Membership is not access -- reaching any data
 * still requires signing in, and signing in requires the magic link sent to
 * that address, which is what actually proves it. What the verified flag is
 * good for is telling an administrator what they are looking at, so it is
 * returned and shown rather than used to filter.
 */
const MemberSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.string(),
  since: z.string(),
});

const CandidateSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  /**
   * False for somebody invited who has not signed in yet. Shown, not filtered
   * on: an administrator adding a colleague they invited an hour ago should
   * see that is what they are doing.
   */
  verified: z.boolean(),
});

const ROLES = ["owner", "admin", "member"] as const;

export function workspaceRoutes({ db, auth }: Deps) {
  /** Managing membership is for owners and admins, not every member. */
  const canManage = async (workspaceId: string, userId: string) => {
    const [row] = await db
      .select({ role: member.role })
      .from(member)
      .where(and(eq(member.organizationId, workspaceId), eq(member.userId, userId)))
      .limit(1);
    return row?.role === "owner" || row?.role === "admin";
  };

  return new OpenAPIHono<Ctx>()
    .openapi(
      createRoute({
        method: "get",
        path: "/workspace/members",
        tags: ["workspace"],
        summary: "Who is in the current workspace",
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({
                  members: z.array(MemberSchema),
                  canManage: z.boolean(),
                }),
              },
            },
            description: "Members of the active workspace.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const me = c.get("user");
        if (!workspaceId || !me) return c.json({ members: [], canManage: false }, 200);

        const rows = await db
          .select({
            userId: member.userId,
            role: member.role,
            since: member.createdAt,
            name: user.name,
            email: user.email,
          })
          .from(member)
          .innerJoin(user, eq(user.id, member.userId))
          .where(eq(member.organizationId, workspaceId));

        return c.json(
          {
            canManage: await canManage(workspaceId, me.id),
            members: rows.map((r) => ({
              userId: r.userId,
              name: r.name,
              email: r.email,
              role: r.role,
              since: r.since.toISOString(),
            })),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path: "/workspace/candidates",
        tags: ["workspace"],
        summary: "Verified users who could be added, matched loosely on name or email",
        request: { query: z.object({ q: z.string().max(64).optional() }) },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({ candidates: z.array(CandidateSchema) }),
              },
            },
            description: "Verified users not already in this workspace.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const me = c.get("user");
        if (!workspaceId || !me || !(await canManage(workspaceId, me.id))) {
          return c.json({ candidates: [] }, 200);
        }

        const q = c.req.valid("query").q?.trim() ?? "";
        // Substring first so a typed prefix behaves predictably, then trigram
        // similarity so a half-remembered surname still finds its person.
        /**
         * Written against the alias, not the Drizzle column.
         *
         * `${user.name}` renders as `"user"."name"`, and the query below
         * aliases the table `u` -- so every search 500'd with an unresolvable
         * column while an empty search worked, which is why it went unnoticed:
         * the list populates on open and only breaks once you type.
         */
        const like = q ? `%${q.toLowerCase()}%` : "";
        const match = q
          ? sql`and (lower(u.name) like ${like}
                  or lower(u.email) like ${like}
                  or u.name % ${q})`
          : sql``;

        const rows = await db.execute(sql`
          select u.id, u.name, u.email, u.email_verified
            from "user" u
           where coalesce(u.banned, false) = false
             and not exists (
               select 1 from member mm
                where mm.user_id = u.id and mm.organization_id = ${workspaceId})
             ${match}
           order by ${q ? sql`similarity(u.name, ${q}) desc,` : sql``} u.name
           limit 20
        `);

        return c.json(
          {
            candidates: (rows.rows as Array<Record<string, unknown>>).map((r) => ({
              userId: String(r.id),
              name: String(r.name),
              email: String(r.email),
              verified: Boolean(r.email_verified),
            })),
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "post",
        path: "/workspace/members",
        tags: ["workspace"],
        summary: "Add an existing account to the workspace",
        request: {
          body: {
            content: {
              "application/json": {
                schema: z.object({
                  userId: z.string().min(1),
                  role: z.enum(ROLES).default("member"),
                }),
              },
            },
          },
        },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({ ok: z.boolean(), message: z.string().nullable() }),
              },
            },
            description: "Added.",
          },
          403: {
            content: {
              "application/json": {
                schema: z.object({ ok: z.boolean(), message: z.string().nullable() }),
              },
            },
            description: "Not permitted.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const me = c.get("user");
        if (!workspaceId || !me || !(await canManage(workspaceId, me.id))) {
          return c.json({ ok: false, message: "Owners and admins only." }, 403);
        }
        const { userId, role } = c.req.valid("json");

        // The account must exist and not be banned. Checked server-side: the
        // client sends an id, and an id is trivially forged. Verification is
        // deliberately not checked -- see the note at the top of this file.
        const [candidate] = await db
          .select({ banned: user.banned })
          .from(user)
          .where(and(eq(user.id, userId), ne(user.id, "")))
          .limit(1);
        if (!candidate || candidate.banned) {
          return c.json(
            {
              ok: false,
              message: candidate
                ? "That account is suspended."
                : "No such account.",
            },
            403,
          );
        }

        try {
          await auth.api.addMember({
            body: { userId, organizationId: workspaceId, role },
            headers: c.req.raw.headers,
          });
        } catch (error) {
          return c.json(
            {
              ok: false,
              message: error instanceof Error ? error.message : "Could not add.",
            },
            403,
          );
        }
        return c.json({ ok: true, message: null }, 200);
      },
    )
    .openapi(
      createRoute({
        method: "delete",
        path: "/workspace/members/{userId}",
        tags: ["workspace"],
        summary: "Remove someone from the workspace",
        request: { params: z.object({ userId: z.string() }) },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: z.object({ ok: z.boolean(), message: z.string().nullable() }),
              },
            },
            description: "Removed.",
          },
          403: {
            content: {
              "application/json": {
                schema: z.object({ ok: z.boolean(), message: z.string().nullable() }),
              },
            },
            description: "Not permitted.",
          },
        },
      }),
      async (c) => {
        const workspaceId = c.get("workspaceId");
        const me = c.get("user");
        if (!workspaceId || !me || !(await canManage(workspaceId, me.id))) {
          return c.json({ ok: false, message: "Owners and admins only." }, 403);
        }
        const { userId } = c.req.valid("param");

        const [target] = await db
          .select({ role: member.role, email: user.email })
          .from(member)
          .innerJoin(user, eq(user.id, member.userId))
          .where(and(eq(member.organizationId, workspaceId), eq(member.userId, userId)))
          .limit(1);

        if (!target) {
          return c.json({ ok: false, message: "Not a member." }, 403);
        }

        // The owner cannot be removed, by anyone, including themselves. A
        // workspace without an owner has nobody who can administer it, and the
        // person who created it should not be evictable from their own work by
        // an admin they invited.
        if (target.role === "owner") {
          return c.json(
            { ok: false, message: "The workspace owner cannot be removed." },
            403,
          );
        }

        try {
          // memberIdOrEmail takes an email or a member id, not a user id.
          await auth.api.removeMember({
            body: { memberIdOrEmail: target.email, organizationId: workspaceId },
            headers: c.req.raw.headers,
          });
        } catch (error) {
          return c.json(
            {
              ok: false,
              message: error instanceof Error ? error.message : "Could not remove.",
            },
            403,
          );
        }
        return c.json({ ok: true, message: null }, 200);
      },
    );
}
