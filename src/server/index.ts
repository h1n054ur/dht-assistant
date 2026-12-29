import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { createApi } from "./app";
import { createAuth } from "./auth/auth";
import { closePool, createDb } from "./db";
import { loadEnv } from "./env";
import { closeRedis, createRedis } from "./redis";
import { TILE_SOURCES, tileRoutes } from "./routes/tiles";

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL);
const auth = createAuth(env, db, redis);

const { app: api } = createApi({ env, db, redis, auth });

const app = new Hono();
app.route("/", api);

// Ground and historical sheets, proxied and cached: the globe asks nobody but
// us, and works with the upstreams unreachable.
app.route("/", tileRoutes(env.TERRAIN_CACHE_DIR, TILE_SOURCES));

// The built SPA. index.html is the fallback so client-side routes deep-link.
app.use("/assets/*", serveStatic({ root: "./dist/client" }));
app.use("/*", serveStatic({ root: "./dist/client" }));
app.get("*", serveStatic({ path: "./dist/client/index.html" }));

const shutdown = async (signal: string) => {
  console.log(`${signal} received, closing connections`);
  await Promise.allSettled([closePool(), closeRedis()]);
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

console.log(`DHT Atlas listening on :${env.PORT}`);

export default { port: env.PORT, fetch: app.fetch };
