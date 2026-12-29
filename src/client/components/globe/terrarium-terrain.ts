import { CustomHeightmapTerrainProvider, WebMercatorTilingScheme } from "cesium";

/**
 * The mesh and shaded relief share the Terrain Tiles dataset hosted on AWS.
 *
 * The tiles are "terrarium" PNGs: elevation packed into colour, one metre per
 * 1/256th of the blue channel, offset so the sea floor is representable.
 * Cesium wants heights, so each tile is decoded and resampled here.
 *
 * `CustomHeightmapTerrainProvider` is the documented way to do this without
 * writing a `TerrainProvider` subclass. What it gives up is a water mask,
 * vertex normals and availability -- so lighting comes from a fixed light
 * rather than from normals baked into the mesh, and a tile past the data's
 * depth returns nothing and the parent is drawn stretched instead.
 */

/** Terrarium tiles are 256 square. */
export const TERRAIN_TILE = 256;

/** What the globe's mesh is built from. Cesium's heightmaps are traditionally 65. */
const SAMPLES = 65;

/**
 * The deepest zoom the terrain mesh asks for.
 *
 * The dataset runs deeper in places, but a heightmap provider has no
 * availability to consult -- it can only ask and see. Past this the parent
 * tile is stretched, which is a soft edge on the shape rather than a hole.
 */
export const DEEPEST = 12;

/**
 * The deepest zoom the *picture* of the ground asks for.
 *
 * Deeper than the mesh, because the two fail differently. Stretching the mesh
 * softens a hillside, which nobody notices. Stretching the imagery stretches
 * the coastline with it, and the coastline is a hard edge -- so at street zoom
 * the Derwent turned into a staircase of blue squares. That only became
 * visible once the 1841 survey gave a reason to go down to street level.
 */
export const GROUND_DEEPEST = 14;

const tiles = new Map<string, Promise<Float32Array | undefined>>();

/**
 * One tile's elevation at full resolution, fetched once however many ask.
 *
 * Both the terrain and the picture of it read this: the mesh resamples it down
 * to a heightmap, and the imagery shades every pixel of it. Sharing the cache
 * is what keeps the shading registered to the shape it is shading.
 */
export function readTerrainTile(
  level: number,
  x: number,
  y: number,
): Promise<Float32Array | undefined> {
  if (level > GROUND_DEEPEST) return Promise.resolve(undefined);
  const key = `${level}/${x}/${y}`;
  let pending = tiles.get(key);
  if (!pending) {
    pending = decode(`/terrain/${key}.png`).catch(() => undefined);
    tiles.set(key, pending);
  }
  return pending;
}

async function decode(url: string): Promise<Float32Array | undefined> {
  const response = await fetch(url);
  if (!response.ok) return undefined;
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = new OffscreenCanvas(TERRAIN_TILE, TERRAIN_TILE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const px = ctx.getImageData(0, 0, TERRAIN_TILE, TERRAIN_TILE).data;

  const heights = new Float32Array(TERRAIN_TILE * TERRAIN_TILE);
  for (let i = 0, h = 0; h < heights.length; i += 4, h++) {
    heights[h] = px[i]! * 256 + px[i + 1]! + px[i + 2]! / 256 - 32768;
  }
  return heights;
}

export function createTerrarumTerrain(): CustomHeightmapTerrainProvider {
  return new CustomHeightmapTerrainProvider({
    width: SAMPLES,
    height: SAMPLES,
    // The tiles are web-mercator XYZ, so the globe must ask for them that way.
    tilingScheme: new WebMercatorTilingScheme(),
    // The map footer credits the terrain even while tiles are loading.
    callback: ((x: number, y: number, level: number) =>
      readTerrainTile(level, x, y).then((heights) => {
        if (!heights) return undefined;
        // Down to the mesh's resolution. The last sample must land on the
        // tile's far edge, not a pixel short, or every tile is a fraction
        // narrower than its neighbour and the seams between them step.
        const mesh = new Float32Array(SAMPLES * SAMPLES);
        for (let row = 0; row < SAMPLES; row++) {
          const sourceRow = Math.round((row * (TERRAIN_TILE - 1)) / (SAMPLES - 1));
          for (let col = 0; col < SAMPLES; col++) {
            const sourceCol = Math.round((col * (TERRAIN_TILE - 1)) / (SAMPLES - 1));
            mesh[row * SAMPLES + col] = heights[sourceRow * TERRAIN_TILE + sourceCol]!;
          }
        }
        return mesh;
      // The documented "return undefined and the parent is drawn" behaviour is
      // not in the published callback type, which admits only heights.
      })) as unknown as CustomHeightmapTerrainProvider.GeometryCallback,
  });
}
