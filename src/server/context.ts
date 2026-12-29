import type Redis from "ioredis";
import type { Auth } from "./auth/auth";
import type { Db } from "./db";
import type { ServerEnv } from "./env";

/** What every route needs. Assembled once at boot, not per request. */
export interface Deps {
  env: ServerEnv;
  db: Db;
  redis: Redis;
  auth: Auth;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthVariables {
  user: SessionUser | null;
  /** The workspace this request acts in; the tenant key RLS reads. */
  workspaceId: string | null;
}

export type Ctx = { Variables: AuthVariables };
