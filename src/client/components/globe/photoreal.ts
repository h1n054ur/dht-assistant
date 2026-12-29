import {
  Cesium3DTileset,
  GoogleMaps,
  createGooglePhotorealistic3DTileset,
  type Viewer,
} from "cesium";

/**
 * Reuse the tileset to avoid a new root tile request on every toggle.
 * Cesium displays the Google logo and per-tile credits with the tileset.
 */
let tileset: Cesium3DTileset | null = null;
let opening: Promise<Cesium3DTileset | null> | null = null;

/**
 * Show or hide it, creating it the first time only.
 *
 * The key arrives from the server per session rather than being built into the
 * bundle, because the server is what counts the sessions and refuses once the
 * month's allowance is spent.
 */
export async function setPhotoreal(
  viewer: Viewer,
  on: boolean,
  key: string | null,
): Promise<boolean> {
  if (!on) {
    if (tileset) tileset.show = false;
    // The globe is our ground again: our own relief, and any historical sheet
    // the reader had chosen, exactly as they left it.
    viewer.scene.globe.show = true;
    return false;
  }

  if (!tileset && key) {
    GoogleMaps.defaultApiKey = key;
    opening ??= createGooglePhotorealistic3DTileset({
      // Google's terms: their tiles go with their geocoder. The atlas has no
      // place geocoder at all -- its search reads our own records -- so this
      // is an acknowledgement rather than a constraint we are working around.
      onlyUsingWithGoogleGeocoder: true,
    })
      .then((created) => {
        // `showCreditsOnScreen` is named in Google's attribution policy.
        created.showCreditsOnScreen = true;
        viewer.scene.primitives.add(created);
        tileset = created;
        return created;
      })
      .catch(() => null);
    await opening;
  }

  if (!tileset) return false;

  tileset.show = true;
  // The photorealistic mesh carries its own ground. Leaving ours underneath
  // makes two terrains fight for the same pixels.
  viewer.scene.globe.show = false;
  return true;
}
