import { cp } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin } from "vite";

/**
 * Cesium's static assets, served from our own origin.
 *
 * Cesium loads workers, shaders, icons and a few third-party bundles at
 * runtime from whatever `CESIUM_BASE_URL` points at. Every published example
 * points it at a CDN. This project serves those assets locally so the map
 * does not need a third-party host for them.
 *
 * So the four directories it actually needs are copied into the build and
 * `CESIUM_BASE_URL` points at ourselves. 23MB on disk, none of it in the
 * JavaScript bundle -- these are fetched on demand, and most never are.
 */
const NEEDED = ["Workers", "Assets", "Widgets", "ThirdParty"] as const;

export function cesiumAssets(): Plugin {
  const from = resolve("node_modules/cesium/Build/Cesium");
  return {
    name: "cesium-assets",
    // The base has to exist before any Cesium module is evaluated.
    config: () => ({ define: { CESIUM_BASE_URL: JSON.stringify("/cesium/") } }),
    async closeBundle() {
      const to = resolve("dist/client/cesium");
      for (const dir of NEEDED) {
        await cp(resolve(from, dir), resolve(to, dir), { recursive: true });
      }
    },
    // In dev the same path is served straight from node_modules.
    configureServer(server) {
      server.middlewares.use("/cesium", (req, res, next) => {
        const path = resolve(from, "." + (req.url ?? "/"));
        if (!path.startsWith(from)) return next();
        void import("node:fs").then(({ createReadStream, existsSync }) => {
          if (!existsSync(path)) return next();
          createReadStream(path).pipe(res);
        });
      });
    },
  };
}
