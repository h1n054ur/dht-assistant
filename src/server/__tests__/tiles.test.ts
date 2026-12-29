import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { TILE_SOURCES, tileRoutes } from "../routes/tiles";

const fresh = Buffer.from([0x89, 0x50, 1, 2, 3, 4]);

async function fixture(cache: boolean) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-tiles-"));
  let hits = 0;
  const server = createServer((_, response) => {
    hits++;
    response.end(fresh);
  });
  onTestFinished(async () => {
    server.close();
    server.closeAllConnections();
    await rm(dir, { recursive: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const app = tileRoutes(dir, [{
    prefix: "example", deepest: 4, cache,
    url: () => `http://127.0.0.1:${address.port}/tile`,
  }]);
  return {
    dir, path: join(dir, "example/3/2/5.tile"), hits: () => hits,
    request: () => app.request("/example/3/2/5.png"),
  };
}

it("passes through without saving, reading an old tile or allowing storage", async () => {
  const { dir, path, request } = await fixture(false);
  const first = await request();
  expect.soft(first.headers.get("cache-control")).toBe("no-store");
  expect.soft(await readdir(dir)).toEqual([]);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "stale");
  const second = await request();
  expect.soft(Buffer.from(await second.arrayBuffer())).toEqual(fresh);
  expect.soft(second.headers.get("cache-control")).toBe("no-store");
  expect(await readFile(path, "utf8")).toBe("stale");
});

it("passes through exactly the six LIST layers without a stated licence", () => {
  expect(TILE_SOURCES).toHaveLength(25);
  expect(TILE_SOURCES.filter(s => s.cache === false).map(s => s.prefix).sort()).toEqual([
    "air-historic", "counties", "grants", "hobart1841", "labels", "streets",
  ]);
  expect(TILE_SOURCES.filter(s => s.cache)).toHaveLength(19);
});

it("saves a kept tile and serves it from disk with immutable caching", async () => {
  const { path, hits, request } = await fixture(true);
  const first = await request();
  expect(first.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(await readFile(path)).toEqual(fresh);
  await writeFile(path, "disk copy");
  const second = await request();
  expect(await second.text()).toBe("disk copy");
  expect(second.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(hits()).toBe(1);
});

it("shares a pass-through fetch only while requests overlap", async () => {
  const { hits, request } = await fixture(false);
  const responses = await Promise.all([request(), request()]);
  for (const response of responses) expect(Buffer.from(await response.arrayBuffer())).toEqual(fresh);
  expect(hits()).toBe(1);
  expect(Buffer.from(await (await request()).arrayBuffer())).toEqual(fresh);
  expect(hits()).toBe(2);
});
