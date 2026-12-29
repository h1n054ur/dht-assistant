import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { eq } from "drizzle-orm";
import { admin, captcha, magicLink, organization } from "better-auth/plugins";
import { notifySignIn } from "./notify";
import type Redis from "ioredis";
import type { Db } from "../db";
import type { ServerEnv } from "../env";
import { sendInviteEmail, sendResetPasswordEmail } from "./email";
import { redisSecondaryStorage } from "./redis-storage";
import * as schema from "./schema";

/**
 * Better Auth owns sessions, cookies, CSRF and rate limiting.
 *
 * Invite-only is a property of the configuration, not a separate gate: magic
 * links run with `disableSignUp`, so a link is only ever issued against a user
 * row that already exists. Creating that row is the invitation.
 */
export function createAuth(env: ServerEnv, db: Db, redis: Redis) {
  const origin = new URL(env.PUBLIC_URL);

  /**
   * localhost and 127.0.0.1 are the same machine but different origins to a
   * browser, and Better Auth rejects an untrusted origin with a 403 that reads
   * like a wrong password. Trust both spellings when serving locally; in any
   * other deployment the configured URL is the only one.
   */
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const trustedOrigins = localHosts.has(origin.hostname)
    ? [...localHosts].map((host) => `${origin.protocol}//${host}:${origin.port}`)
    : [env.PUBLIC_URL];

  return betterAuth({
    appName: "DHT Atlas",
    database: drizzleAdapter(db, { provider: "pg", schema }),
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins,
    secret: env.BETTER_AUTH_SECRET,
    basePath: "/api/auth",

    /**
     * Sessions live in Redis so a session check is a cache read rather than a
     * database round trip. This adapter implements the full interface,
     * including `increment` and `getAndDelete` -- see redis-storage.ts for why
     * that sentence exists.
     */
    secondaryStorage: redisSecondaryStorage(redis),

    // Password is the everyday sign-in; Better Auth hashes with scrypt.
    // disableSignUp is what keeps this invitation-only: the endpoint exists but
    // will not create an account, so there is no public way in.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 8,
      requireEmailVerification: false,
      sendResetPassword: async ({ user, url }) => {
        await sendResetPasswordEmail(env, user.email, url);
      },
    },

    advanced: {
      /**
       * Behind Docker's NAT every request appears to come from the gateway, so
       * rate limiting falls back to one shared bucket for all callers -- which
       * means one noisy client can lock everyone out.
       *
       * cf-connecting-ip is set by Cloudflare on the way through the tunnel
       * and cannot be forged by the caller. x-forwarded-for deliberately is
       * not trusted: anyone can send it, and trusting it would let a caller
       * evade the limit by inventing an address per request.
       */
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
    },

    rateLimit: {
      enabled: true,
      // Redis provides atomic increments for rate limits.
      storage: "secondary-storage",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 300, max: 10 },
        "/sign-in/magic-link": { window: 300, max: 5 },
      },
    },

    databaseHooks: {
      session: {
        create: {
          // A session without a workspace sees no data. Use the oldest
          // membership as a stable default until the user switches.
          before: async (session) => {
            const [first] = await db
              .select({ organizationId: schema.member.organizationId })
              .from(schema.member)
              .where(eq(schema.member.userId, session.userId))
              .orderBy(schema.member.createdAt)
              .limit(1);
            if (!first) return;
            return {
              data: { ...session, activeOrganizationId: first.organizationId },
            };
          },

          /**
           * A session row is created once per sign-in, which makes this the
           * one place that sees every way in -- password, magic link, and any
           * future method -- without having to be taught about each of them.
           *
           * It never awaits and never throws: an audit signal that can fail a
           * sign-in is worse than no audit signal.
           */
          after: async (session) => {
            try {
              const [account] = await db
                .select({
                  name: schema.user.name,
                  email: schema.user.email,
                  role: schema.user.role,
                })
                .from(schema.user)
                .where(eq(schema.user.id, session.userId))
                .limit(1);

              notifySignIn(env, {
                userId: session.userId,
                name: account?.name ?? null,
                email: account?.email ?? null,
                role: account?.role ?? null,
                ipAddress: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
                at: session.createdAt ?? new Date(),
              });
            } catch (error) {
              console.warn("sign-in notice skipped:", error);
            }
          },
        },
      },
    },

    plugins: [
      // Workspaces. `session.activeOrganizationId` is the tenant key that
      // row-level security reads through withTenant(). Treat a switch as user
      // input: membership is verified server-side before it is trusted.
      organization({
        allowUserToCreateOrganization: true,
        organizationLimit: 20,
        membershipLimit: 50,
        creatorRole: "owner",
        sendInvitationEmail: async ({ email, id }) => {
          await sendInviteEmail(
            env,
            email,
            `${env.PUBLIC_URL}/welcome?invitationId=${encodeURIComponent(id)}`,
            48,
          );
        },
      }),

      // User management is Better Auth's own: listing, creating, banning and
      // role changes. A parallel admin surface beside it is the "two session
      // systems" mistake in a different costume.
      admin({ defaultRole: "user", adminRoles: ["admin"] }),

      // Turnstile on the endpoints a stranger can reach. Better Auth verifies
      // the token itself; hand-rolling siteverify alongside would be a second
      // code path guarding the same door.
      ...(env.TURNSTILE_SECRET_KEY
        ? [
            captcha({
              provider: "cloudflare-turnstile" as const,
              secretKey: env.TURNSTILE_SECRET_KEY,
              allowedHostnames: [origin.hostname],
              endpoints: [
                "/sign-in/email",
                "/sign-in/magic-link",
              ],
            }),
          ]
        : []),

      // Magic links are the invitation and recovery path, not the daily login.
      // They exist so a new user can get in once and set a password, and so
      // someone locked out has a way back.
      magicLink({
        disableSignUp: true,
        expiresIn: 60 * 60 * 24,
        sendMagicLink: async ({ email, url }) => {
          await sendInviteEmail(env, email, url, 24);
        },
      }),

    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
