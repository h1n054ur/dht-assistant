import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

function readEnvFile(): Record<string, string> {
  if (!existsSync(".env")) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) out[match[1]!] = match[2]!;
  }
  return out;
}

export default defineConfig({
  resolve: {
    alias: { "@": new URL("./src", import.meta.url).pathname },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    /**
     * The row-level-security test runs against a real Postgres, and its
     * credentials live in .env like everything else's.
     *
     * Vitest runs under Node, which does not read .env the way `bun run`
     * does, so without this the test connected as a placeholder user, failed
     * authentication, and reported as a broken test rather than an unconfigured
     * one. Read here rather than adding dotenv: it is four lines and the file
     * format is trivial.
     */
    env: readEnvFile(),
  },
});
