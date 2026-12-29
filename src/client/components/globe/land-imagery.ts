import { Event as CesiumEvent, WebMercatorTilingScheme, type ImageryProvider } from "cesium";
import { readTerrainTile, TERRAIN_TILE, GROUND_DEEPEST } from "./terrarium-terrain";

/**
 * The ground: land, sea, elevation and relief, drawn from the elevation itself.
 *
 * CustomHeightmapTerrainProvider has no vertex normals for Cesium to shade.
 * Computing relief from the same elevation samples aligns the shading with
 * the mesh and puts the coast where the land rises out of the water.
 */

/** Where the light comes from: north-west, 45 degrees up. Engravers' convention. */
const AZIMUTH = (315 * Math.PI) / 180;
const ALTITUDE = (45 * Math.PI) / 180;

/** Metres across one pixel of a 256-wide tile at the equator, at zoom 0. */
const EQUATOR_PIXEL = 156_543.03392;

type Rgb = [number, number, number];

function parseRgb(value: string): Rgb {
  const [r, g, b] = value.match(/\d+(\.\d+)?/g)!.map(Number);
  return [r!, g!, b!];
}

/** Relief ramp in metres. */
const STOPS = [0, 50, 150, 350, 600, 900, 1200, 1617];

function ramp(colours: Rgb[], height: number): Rgb {
  if (height <= STOPS[0]!) return colours[0]!;
  for (let i = 1; i < STOPS.length; i++) {
    if (height > STOPS[i]!) continue;
    const t = (height - STOPS[i - 1]!) / (STOPS[i]! - STOPS[i - 1]!);
    const a = colours[i - 1]!;
    const b = colours[i]!;
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  }
  return colours[colours.length - 1]!;
}

export function createGroundImagery(palette: Record<string, string>): ImageryProvider {
  const tilingScheme = new WebMercatorTilingScheme();
  const errorEvent = new CesiumEvent();
  const sea = parseRgb(palette["--color-map-sea"]!);
  const relief: Rgb[] = STOPS.map((_, i) => parseRgb(palette[`--color-relief-${i}`]!));

  const provider = {
    tileWidth: TERRAIN_TILE,
    tileHeight: TERRAIN_TILE,
    maximumLevel: GROUND_DEEPEST,
    minimumLevel: 0,
    tilingScheme,
    rectangle: tilingScheme.rectangle,
    tileDiscardPolicy: undefined,
    errorEvent,
    credit: undefined,
    proxy: undefined,
    hasAlphaChannel: false,
    getTileCredits: () => [],
    pickFeatures: () => undefined,

    async requestImage(x: number, y: number, level: number) {
      const heights = await readTerrainTile(level, x, y);
      const canvas = document.createElement("canvas");
      canvas.width = TERRAIN_TILE;
      canvas.height = TERRAIN_TILE;
      const ctx = canvas.getContext("2d");
      if (!ctx) return canvas;

      const image = ctx.createImageData(TERRAIN_TILE, TERRAIN_TILE);
      const px = image.data;

      if (!heights) {
        // No elevation here: open water as far as this tile knows.
        for (let i = 0; i < px.length; i += 4) {
          px[i] = sea[0]; px[i + 1] = sea[1]; px[i + 2] = sea[2]; px[i + 3] = 255;
        }
        ctx.putImageData(image, 0, 0);
        return canvas;
      }

      // Slope needs a real distance, and a mercator pixel shrinks with
      // latitude -- without this, shading strengthens towards the poles.
      const rect = tilingScheme.tileXYToRectangle(x, y, level);
      const midLat = (rect.north + rect.south) / 2;
      const spacing = (EQUATOR_PIXEL * Math.cos(midLat)) / 2 ** level;

      const at = (col: number, row: number) =>
        heights[
          Math.min(TERRAIN_TILE - 1, Math.max(0, row)) * TERRAIN_TILE +
            Math.min(TERRAIN_TILE - 1, Math.max(0, col))
        ]!;

      for (let row = 0; row < TERRAIN_TILE; row++) {
        for (let col = 0; col < TERRAIN_TILE; col++) {
          const i = (row * TERRAIN_TILE + col) * 4;
          const height = at(col, row);
          px[i + 3] = 255;

          if (height < 0) {
            px[i] = sea[0]; px[i + 1] = sea[1]; px[i + 2] = sea[2];
            continue;
          }

          // Weight the slope on either side of the pixel.
          const dzdx =
            (at(col + 1, row - 1) + 2 * at(col + 1, row) + at(col + 1, row + 1) -
             at(col - 1, row - 1) - 2 * at(col - 1, row) - at(col - 1, row + 1)) /
            (8 * spacing);
          const dzdy =
            (at(col - 1, row + 1) + 2 * at(col, row + 1) + at(col + 1, row + 1) -
             at(col - 1, row - 1) - 2 * at(col, row - 1) - at(col + 1, row - 1)) /
            (8 * spacing);

          const slope = Math.atan(Math.hypot(dzdx, dzdy));
          const aspect = Math.atan2(dzdy, -dzdx);
          const lit = Math.max(
            0,
            Math.cos(ALTITUDE) * Math.sin(slope) * Math.cos(AZIMUTH - aspect) +
              Math.sin(ALTITUDE) * Math.cos(slope),
          );
          // Half shading, half flat colour: relief that reads without turning
          // the ramp into mud, and never a black hillside.
          const shade = 0.55 + 0.45 * lit;

          const colour = ramp(relief, height);
          px[i] = Math.min(255, colour[0] * shade);
          px[i + 1] = Math.min(255, colour[1] * shade);
          px[i + 2] = Math.min(255, colour[2] * shade);
        }
      }

      ctx.putImageData(image, 0, 0);
      return canvas;
    },
  };

  return provider as unknown as ImageryProvider;
}
