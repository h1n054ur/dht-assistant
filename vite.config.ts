import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { cesiumAssets } from "./build/cesium-assets-plugin";

export default defineConfig(({ mode }) => {
  // Without a public site key the sign-in page omits the Turnstile widget.
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [
      // Must precede the react plugin so generated route files are transformed.
      tanstackRouter({
        target: "react",
        routesDirectory: "./src/client/routes",
        generatedRouteTree: "./src/client/routeTree.gen.ts",
        autoCodeSplitting: true,
      }),
      react(),
      tailwindcss(),
      paraglideVitePlugin({
        project: "./project.inlang",
        outdir: "./src/client/paraglide",
        // Declarations are what turn a deleted message key into a compile error
        // rather than a blank string at runtime.
        emitTsDeclarations: true,
        emitReadme: false,
        strategy: ["baseLocale"],
      }),
      cesiumAssets(),
    ],
    build: {
      outDir: "dist/client",
      emptyOutDir: true,
    },
    server: {
      proxy: { "/api": "http://localhost:3000" },
    },
    define: {
      "import.meta.env.VITE_TURNSTILE_SITE_KEY": JSON.stringify(
        env.TURNSTILE_SITE_KEY ?? "",
      ),
    },
    resolve: {
      alias: { "@": new URL("./src", import.meta.url).pathname },
      /**
       * One React, one styled-components.
       *
       * Kepler's components are CommonJS and reach for these by name from
       * inside their own tree; without deduping, the bundle ends up with a
       * second copy whose internals are null, and every hook it calls throws
       * "cannot read properties of null (reading 'useMemo')".
       */
      dedupe: ["react", "react-dom", "styled-components"],
    },
  };
});
