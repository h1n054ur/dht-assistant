import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Hono } from "hono";
import { SHEETS } from "../../shared/sheets";

/**
 * Proxy terrain and map tiles so readers need not contact the providers.
 * Only cacheable sources can serve saved tiles when the provider is offline.
 * Other sources share a fetch only while it is in progress.
 *
 * The path is integers and a sheet name from a fixed list, so this cannot be
 * pointed at anything its caller chooses. That matters: a proxy that forwards
 * an arbitrary URL is an open proxy, and this is deliberately not one.
 */
export interface TileSource {
  /** Where the browser asks: `/{prefix}/{z}/{x}/{y}.png`. */
  prefix: string;
  cache: boolean;
  /** Where we ask. Given tile coordinates, returns an absolute URL. */
  url: (z: number, x: number, y: number) => string;
  /** Deepest zoom the upstream actually has. Past it, 404 rather than ask. */
  deepest: number;
}

/** PNG and JPEG both arrive; the bytes say which, so the cache need not. */
function contentType(bytes: Uint8Array): string {
  return bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : "image/jpeg";
}

export function tileRoutes(cacheDir: string, sources: TileSource[]) {
  const app = new Hono();

  for (const source of sources) {
    const pending = new Map<string, Promise<Uint8Array | null>>();

    async function tile(z: number, x: number, y: number) {
      const key = `${source.prefix}/${z}/${x}/${y}`;
      const path = source.cache ? join(cacheDir, `${key}.tile`) : null;
      if (path) {
        try {
          return new Uint8Array(await readFile(path));
        } catch {
          // Not cached yet.
        }
      }

      // One fetch per tile however many requests arrive together, which is
      // exactly what a globe filling its view does.
      let inflight = pending.get(key);
      if (!inflight) {
        inflight = (async () => {
          const response = await fetch(source.url(z, x, y));
          if (!response.ok) return null;
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (path) {
            await mkdir(dirname(path), { recursive: true });
            await writeFile(path, bytes);
          }
          return bytes;
        })()
          .catch(() => null)
          .finally(() => pending.delete(key));
        pending.set(key, inflight);
      }
      return inflight;
    }

    app.get(`/${source.prefix}/:z/:x/:file`, async (c) => {
      const z = Number(c.req.param("z"));
      const x = Number(c.req.param("x"));
      const file = c.req.param("file");
      const y = Number(file.replace(/\.(png|jpg|jpeg)$/, ""));
      const span = 2 ** z;
      if (
        !Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) ||
        z < 0 || z > source.deepest || x < 0 || x >= span || y < 0 || y >= span
      ) {
        return c.text("no such tile", 400);
      }

      const bytes = await tile(z, x, y);
      // A missing tile is ordinary: a survey covers the streets it covers, and
      // elevation is shallower in some places than others. The globe draws the
      // parent stretched, or nothing at all.
      if (!bytes) return c.text("no such tile", 404);

      return c.body(bytes as unknown as ArrayBuffer, 200, {
        "content-type": contentType(bytes),
        "cache-control": source.cache ? "public, max-age=31536000, immutable" : "no-store",
      });
    });
  }

  return app;
}

/**
 * The sources.
 *
 * The mesh and hillshade both use AWS Terrain Tiles.
 *
 * Everything else is a sheet from the Tasmanian government's LIST, defined
 * once in `shared/sheets.ts` so the chooser and these routes cannot disagree
 * about what exists. ArcGIS names its tiles row-then-column, which is y before
 * x -- the one difference from every other tile server.
 *
 * © State of Tasmania, credited wherever a sheet is drawn.
 */
export const TILE_SOURCES: TileSource[] = [
  {
    prefix: "terrain",
    cache: true,
    url: (z, x, y) =>
      `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
    deepest: 15,
  },
  ...SHEETS.map((sheet) => ({
    prefix: sheet.id,
    cache: sheet.cache,
    url: (z: number, x: number, y: number) =>
      `https://services.thelist.tas.gov.au/arcgis/rest/services/${sheet.service}` +
      `/MapServer/tile/${z}/${y}/${x}`,
    deepest: sheet.deepest,
  })),
];
