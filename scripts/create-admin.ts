/**
 * Create the first administrator.
 *
 * There is no public sign-up (`disableSignUp`), and the admin plugin's
 * createUser needs an existing admin to authorise it -- so the first account
 * cannot be made through the API. This writes it directly, using Better Auth's
 * own scrypt hashing so the row is indistinguishable from one the app made.
 *
 *   bun run scripts/create-admin.ts "Example Admin" admin@example.org workspace-slug
 *   Supply the password on standard input.
 *
 * An account with no workspace is an account that cannot see anything: the
 * atlas reads its data through an active organisation, so a user with no
 * member row lands on "Choose a workspace to see its data" and has no way to
 * choose one. Membership is part of creating the account, not a follow-up.
 *
 * No email is sent. Run this only against the database you intend to manage.
 *
 * `account.issuer` must be `local:credential`. Better Auth 1.7.2 matches
 * credential accounts on it, and the @better-auth/cli that would have
 * generated this schema predates the column -- omitting it makes every
 * password sign-in fail as "user not found".
 */
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { createDb, closePool } from "../src/server/db";
import { account, member, organization, user } from "../src/server/auth/schema";

const [name, email, orgSlug] = process.argv.slice(2);
if (!name || !email || !orgSlug || process.argv.length !== 5 || process.stdin.isTTY) {
  console.error(
    'usage: pipe a password to bun run scripts/create-admin.ts "Example Admin" admin@example.org workspace-slug',
  );
  process.exit(1);
}
const password = (await Bun.stdin.text()).replace(/\r?\n$/, "");
if (password.length < 8) {
  console.error("password must be at least 8 characters");
  process.exit(1);
}

const url = process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("set MIGRATE_DATABASE_URL or DATABASE_URL");
  process.exit(1);
}

const db = createDb(url);

try {
  const [org] = await db
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .where(eq(organization.slug, orgSlug))
    .limit(1);

  if (!org) {
    console.error("organisation not found");
    process.exit(1);
  }

  const [existing] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);

  if (existing) {
    console.error("an account with that email already exists");
    process.exit(1);
  }

  const userId = crypto.randomUUID();
  const now = new Date();

  await db.insert(user).values({
    id: userId,
    name,
    email,
    emailVerified: true,
    role: "admin",
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(account).values({
    id: crypto.randomUUID(),
    accountId: userId,
    providerId: "credential",
    issuer: "local:credential",
    userId,
    password: await hashPassword(password),
    createdAt: now,
    updatedAt: now,
  });

  /**
   * "admin" here, not "owner": the organisation has one owner and adding a
   * second would let either delete the workspace out from under the other.
   * Admin can do everything short of that.
   */
  await db.insert(member).values({
    id: crypto.randomUUID(),
    organizationId: org.id,
    userId,
    role: "admin",
    createdAt: now,
  });

  console.log("created administrator in the requested organisation");
} finally {
  await closePool();
}
