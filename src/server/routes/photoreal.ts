import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Ctx, Deps } from "../context";

/**
 * Google's photorealistic globe, metered so it cannot cost anything.
 *
 * Google bills the **root tile request** and nothing else -- their words:
 * "Tile requests for Photorealistic 3D Tiles don't impact your daily quota".
 * The event is counted when the tileset is created.
 *
 * Which is the whole design here. Google forbids proxying their tiles, so the
 * browser must talk to them directly and we cannot meter the traffic. What we
 * *can* meter is the key: it is handed out one session at a time, counted, and
 * withheld once the month's allowance is spent. No key, no root request, no
 * charge. It fails closed.
 *
 * This is the second of two locks. The first is a hard quota cap set on the
 * Google Cloud project itself, which is what actually makes a charge
 * impossible; this one keeps us from ever reaching it, and lets the interface
 * say why rather than failing at Google's end with nothing to show a reader.
 */

/** Local monthly session allowance. Configure provider quotas separately. */
const ALLOWANCE = 800;

const GrantSchema = z.object({
  /** Whether this session may create a tileset. */
  allowed: z.boolean(),
  /** Sessions granted this month, including this one. */
  used: z.number(),
  allowance: z.number(),
  /**
   * The API key, and only when allowed. Referrer-restricted at Google's end
   * and visible in the page once used -- Google's own policy puts it there --
   * but there is no reason to hand it to anyone we are not about to serve.
   */
  key: z.string().nullable(),
});

export function photorealRoutes({ redis, env }: Pick<Deps, "redis" | "env">) {
  return new OpenAPIHono<Ctx>().openapi(
    createRoute({
      method: "post",
      path: "/photoreal/grant",
      tags: ["atlas"],
      summary: "Ask to open Google's photorealistic globe, and be counted",
      description:
        "Google bills the root tile request, so this counts sessions rather " +
        "than tiles. Returns the key only while the month's allowance holds.",
      responses: {
        200: {
          content: { "application/json": { schema: GrantSchema } },
          description: "Whether this session may open the tileset.",
        },
      },
    }),
    async (c) => {
      const key = env.GOOGLE_MAPS_API_KEY;
      if (!key) {
        return c.json(
          { allowed: false, used: 0, allowance: ALLOWANCE, key: null },
          200,
        );
      }

      // Keyed by billing month, and left to expire on its own.
      const month = new Date().toISOString().slice(0, 7);
      const counter = `photoreal:${month}`;
      const used = await redis.incr(counter);
      if (used === 1) {
        // Forty days: long enough to outlive the month, short enough that old
        // counters do not accumulate.
        await redis.expire(counter, 60 * 60 * 24 * 40);
      }

      /*
       * Counted before the decision, deliberately. If the allowance is spent
       * the counter still rises and the key is still withheld -- an overcount
       * costs a reader a view, an undercount could cost money.
       */
      const allowed = used <= ALLOWANCE;
      return c.json(
        { allowed, used, allowance: ALLOWANCE, key: allowed ? key : null },
        200,
      );
    },
  );
}
