import { Scalar } from "@scalar/hono-api-reference";
import { OpenAPIHono } from "@hono/zod-openapi";
import { requireUser, withUser } from "./auth/middleware";
import type { Ctx, Deps } from "./context";
import { atlasRoutes } from "./routes/atlas";
import { photorealRoutes } from "./routes/photoreal";
import { searchRoutes } from "./routes/search";
import { entityRoutes } from "./routes/entity";
import { browseRoutes } from "./routes/browse";
import { datasetRoutes } from "./routes/datasets";
import { facetRoutes } from "./routes/facets";
import { recordRoutes } from "./routes/records";
import { workspaceRoutes } from "./routes/workspace";
import { inviteRoutes } from "./routes/invite";
import { healthRoutes, systemRoutes } from "./routes/system";

/**
 * The API. Built as a factory over its dependencies so tests can hand it a
 * throwaway database rather than reaching for module state.
 */
export function createApi(deps: Deps) {
  const api = new OpenAPIHono<Ctx>()
    .route("/", systemRoutes(deps))
    .route("/", inviteRoutes(deps))
    .route("/", atlasRoutes(deps))
    .route("/", photorealRoutes(deps))
    .route("/", facetRoutes(deps))
    .route("/", searchRoutes(deps))
    .route("/", entityRoutes(deps))
    .route("/", browseRoutes(deps))
    .route("/", datasetRoutes(deps))
    .route("/", recordRoutes(deps))
    .route("/", workspaceRoutes(deps));

  const app = new OpenAPIHono<Ctx>().basePath("/api");

  // Better Auth owns everything under /api/auth: sign-in, magic links, the
  // session cookies, CSRF and its own rate limiting.
  app.on(["GET", "POST"], "/auth/*", (c) => deps.auth.handler(c.req.raw));

  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: {
      version: "0.2.0",
      title: "DHT Atlas",
      description:
        "Read API over historical research datasets. Access is by invitation; there is no public sign-up.",
    },
  });
  app.get("/docs", Scalar({ url: "/api/openapi.json", pageTitle: "DHT Atlas API" }));

  // Health only -- mounting all of systemRoutes here would put /me and
  // /set-password outside the guard as well.
  app.route("/", healthRoutes(deps));

  app.use("/*", withUser(deps));
  app.use("/*", requireUser);
  app.route("/", api);

  // Errors are values at the API edge: a thrown error still leaves as a typed
  // body rather than an HTML stack trace.
  app.onError((err, c) => {
    console.error("unhandled", { message: err.message, stack: err.stack });
    return c.json(
      { error: { code: "internal_error", message: "Unexpected server error." } },
      500,
    );
  });

  app.notFound((c) =>
    c.json({ error: { code: "not_found", message: "No such API route." } }, 404),
  );

  return { app, api };
}

/** The RPC surface the client infers its types from. */
export type ApiRoutes = ReturnType<typeof createApi>["api"];
