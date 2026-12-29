import { z } from "zod";

/** Environment variables are validated once at startup. */
const optionalUrl = z
  .string()
  .transform((v) => (v.trim() === "" ? undefined : v))
  .pipe(z.string().url().optional())
  .optional();

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
  PORT: z.coerce.number().int().positive().default(3000),

  /** app_runtime, never the owner: a table's owner bypasses RLS. */
  DATABASE_URL: z.string().min(1),
  /** atlas_owner. Migrations only, never the request path. */
  MIGRATE_DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1),

  BETTER_AUTH_SECRET: z.string().min(16),
  BETTER_AUTH_URL: z.string().url(),
  PUBLIC_URL: z.string().url(),

  /** Persistent directory for cached elevation tiles. */
  TERRAIN_CACHE_DIR: z.string().default(".cache/terrain"),
  /** Without a key, Google Photorealistic 3D Tiles are unavailable. */
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  TURNSTILE_SITE_KEY: z.string().default(""),
  TURNSTILE_SECRET_KEY: z.string().default(""),

  /** The email relay Worker: Cloudflare's send_email binding is Workers-only. */
  EMAIL_RELAY_URL: optionalUrl,
  EMAIL_RELAY_SECRET: z.string().optional(),
  EMAIL_FROM: z.string().default("noreply@example.org"),

  /** Optional sign-in webhook. Treat the URL as a credential. */
  DISCORD_WEBHOOK_URL: optionalUrl,
  /** Comma-separated addresses whose sign-ins are not announced. */
  DISCORD_NOTIFY_SKIP_EMAILS: z.string().optional(),

  UPLOADS_DIR: z.string().default("/srv/uploads"),
});

export type ServerEnv = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return parsed.data;
}
