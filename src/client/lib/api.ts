import { hc } from "hono/client";
import type { ApiRoutes } from "@/server/app";

/**
 * Typed RPC client. Types are inferred from the server's route definitions, so
 * changing a response schema surfaces as a compile error in the component that
 * reads it. Same origin: the app container serves the SPA.
 */
export const api = hc<ApiRoutes>("/api");
