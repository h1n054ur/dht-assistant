/**
 * Read screenshot pixels to detect missing terrain even when entities load.
 *
 *   ATLAS_EMAIL=... ATLAS_PASSWORD=... node scripts/behaviour/globe.mjs
 *
 * The frame lands in /tmp/shots/atlas/globe.png so the run can also be looked at.
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.ATLAS_URL;
const EMAIL = process.env.ATLAS_EMAIL;
const PASSWORD = process.env.ATLAS_PASSWORD;
const SHOTS = "/tmp/shots/atlas";
const DISTRICT = process.env.ATLAS_DISTRICT;

if (!BASE || !EMAIL || !PASSWORD || !DISTRICT) {
  console.error("set ATLAS_URL, ATLAS_EMAIL, ATLAS_PASSWORD and ATLAS_DISTRICT for your local dataset");
  process.exit(2);
}
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(BASE).hostname)) {
  console.error("ATLAS_URL must point to a local development server");
  process.exit(2);
}
const OWN = new URL(BASE).host;
mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` -- ${detail}`}`);
  if (!ok) failures++;
};

const browser = await chromium.launch({
  // Software rendering. Worth knowing: nothing in Cesium's geometry pipeline
  // draws here, which is why the coast is imagery rather than polygons.
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();

const hosts = new Set();
const errors = [];
let terrainTiles = 0;
page.on("request", (r) => {
  try { hosts.add(new URL(r.url()).host); } catch {}
  if (r.url().includes("/terrain/")) terrainTiles++;
});
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await page.goto(`${BASE}/sign-in`);
await page.fill('input[type="email"]', EMAIL);
await page.fill('input[type="password"]', PASSWORD);
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.includes("sign-in"), { timeout: 60_000 }).catch(() => {});
if (page.url().includes("sign-in")) {
  console.error("sign-in failed; check ATLAS_EMAIL and ATLAS_PASSWORD");
  process.exit(2);
}

// Only what the globe route itself asks for.
hosts.clear();
const started = Date.now();
await page.goto(`${BASE}/`);
await page.waitForSelector("canvas", { timeout: 30_000 });
const toCanvas = Date.now() - started;
// Cesium runs a render loop and streams its own tiles; give it a settled view.
await page.waitForTimeout(8000);

const shot = await page.screenshot({ path: `${SHOTS}/globe.png` });

const state = await page.evaluate(() => {
  const viewer = window.__atlasGlobe;
  const canvas = document.querySelector("canvas");
  const box = canvas.getBoundingClientRect();
  const carto = viewer?.camera.positionCartographic;
  return {
    canvas: [canvas.width, canvas.height],
    pane: [Math.round(box.width), Math.round(box.height)],
    marks: viewer?.entities.values.length ?? 0,
    imageryLayers: viewer?.imageryLayers.length ?? 0,
    camera: carto
      ? {
          lon: +((carto.longitude * 180) / Math.PI).toFixed(2),
          lat: +((carto.latitude * 180) / Math.PI).toFixed(2),
          km: Math.round(carto.height / 1000),
        }
      : null,
    creditsVisible: !!document.querySelector(".cesium-widget-credits")?.offsetParent,
    /**
     * Ground under two known points.
     *
     * Terrain that loads but is never sampled looks exactly like terrain that
     * did not load, so the check is a height, not a tile count: kunanyi /
     * Mount Wellington stands about 1270m over Hobart, and Storm Bay beside it
     * is sea. A globe with no terrain answers zero to both.
     */
    mountain: viewer?.scene.globe.getHeight(
      new (Object.getPrototypeOf(viewer.camera.positionCartographic).constructor)(
        (147.237 * Math.PI) / 180, (-42.896 * Math.PI) / 180, 0,
      ),
    ) ?? null,
    bay: viewer?.scene.globe.getHeight(
      new (Object.getPrototypeOf(viewer.camera.positionCartographic).constructor)(
        (147.55 * Math.PI) / 180, (-43.1 * Math.PI) / 180, 0,
      ),
    ) ?? null,
  };
});

/**
 * A colour census of the frame.
 *
 * Reading back the live WebGL canvas returns black once the frame is gone, so
 * the screenshot goes back into the page as an image and is sampled there.
 */
const census = await page.evaluate(async ({ png, box }) => {
  const image = new Image();
  image.src = png;
  await image.decode();
  const surface = document.createElement("canvas");
  surface.width = box.w;
  surface.height = box.h;
  const ctx = surface.getContext("2d");
  ctx.drawImage(image, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  const px = ctx.getImageData(0, 0, box.w, box.h).data;
  const seen = new Map();
  for (let i = 0; i < px.length; i += 4) {
    const key = `${px[i] >> 3},${px[i + 1] >> 3},${px[i + 2] >> 3}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const total = px.length / 4;
  const ranked = [...seen.entries()].sort((a, b) => b[1] - a[1]);
  return {
    shades: seen.size,
    top: ranked.slice(0, 3).map(([key, n]) => ({
      rgb: key.split(",").map((v) => +v * 8),
      share: +(n / total).toFixed(3),
    })),
    // Everything that is not the single commonest colour. The sea is one flat
    // colour and the land is hundreds, so this is the island's share of frame.
    notSea: +(1 - ranked[0][1] / total).toFixed(3),
  };
}, {
  png: `data:image/png;base64,${shot.toString("base64")}`,
  box: { x: 264, y: 88, w: 1112, h: 788 },
});

console.log(JSON.stringify({ ...state, toCanvas, terrainTiles, census }, null, 2));
console.log();

check("canvas fills the pane", state.canvas[0] === state.pane[0] && state.canvas[1] === state.pane[1],
  `${state.canvas.join("x")} in ${state.pane.join("x")}`);
const places = await (await page.request.get(`${BASE}/api/atlas/places?from=1803&to=1900`)).json();
const expected = places.places.filter((place) => place.events > 0).length;
check("place marks drawn", expected > 0 && state.marks === expected, `${state.marks} of ${expected} entities`);
/*
 * One layer until a sheet is asked for: the ground, drawn from elevation. The
 * count matters because what it guards against is Cesium quietly adding its
 * own default Bing layer -- a third-party request, and a photograph of the
 * present sitting under an 1841 offence.
 */
check("one imagery layer, ours", state.imageryLayers === 1,
  `${state.imageryLayers} layers`);
check("camera over Tasmania", state.camera && state.camera.lon > 143 && state.camera.lon < 150
  && state.camera.lat < -39 && state.camera.lat > -45, JSON.stringify(state.camera));
/*
 * The planet hides what is behind it.
 *
 * This reads the rule, not the picture. An earlier version asked `pick`, which
 * reads the rendered scene and therefore reads the driver: software rendering
 * can disagree with hardware rendering about far-side marks.
 * The rule is a dot product and gives
 * the same answer on every machine, which is exactly why the marks are hidden
 * by it rather than by the depth buffer.
 */
const farSide = await page.evaluate(() => {
  const viewer = window.__atlasGlobe;
  const now = viewer.clock.currentTime;
  const ellipsoid = viewer.scene.globe.ellipsoid;
  const eye = viewer.camera.positionWC;
  let behind = 0;
  let stillShown = 0;
  for (const entity of viewer.entities.values) {
    if (!entity.billboard) continue;
    const at = entity.position?.getValue(now);
    if (!at) continue;
    const normal = ellipsoid.geodeticSurfaceNormal(at, {});
    const towards =
      normal.x * (eye.x - at.x) + normal.y * (eye.y - at.y) + normal.z * (eye.z - at.z);
    if (towards >= 0) continue;
    behind++;
    if (entity.billboard.show?.getValue?.(now) ?? true) stillShown++;
  }
  return { behind, stillShown };
});
check("the planet hides what is behind it",
  farSide.behind > 0 && farSide.stillShown === 0,
  `${farSide.stillShown} of ${farSide.behind} far-side marks still shown`);

check("terrain tiles fetched", terrainTiles > 20, `${terrainTiles} tiles`);
/*
 * Relief, not a fixed number. The sampled height moves with whichever tile
 * level happens to be loaded -- 748m at one depth, 555m at another, both
 * correct for a 30m dataset over a 1,271m peak. What has to be true is that
 * the mountain stands well clear of the water beside it.
 */
check("terrain has relief",
  state.mountain !== null && state.bay !== null
    && state.mountain > 300 && state.mountain - state.bay > 300,
  `kunanyi ${state.mountain === null ? "no sample" : Math.round(state.mountain) + "m"}, `
  + `Storm Bay ${state.bay === null ? "no sample" : Math.round(state.bay) + "m"}`);
check("Cesium credits visible", state.creditsVisible);
check("Australian terrain credited", await page.getByText(
  /Australia terrain data © Commonwealth of Australia \(Geoscience Australia\) 2017/,
).isVisible());
/*
 * A historical sheet is a second layer, and it still comes from us. This is
 * the check that would catch the sheets being read straight from the LIST --
 * which works, and would mean every reader announcing themselves to a state
 * government and the atlas breaking when that server does.
 */
await page.selectOption('[data-testid="sheet"]', "counties");
await page.waitForTimeout(6000);
const withSheet = await page.evaluate(() => window.__atlasGlobe.imageryLayers.length);
check("a sheet adds a second layer", withSheet === 2, `${withSheet} layers`);
await page.screenshot({ path: `${SHOTS}/globe-sheet.png` });

check("no third-party requests", [...hosts].every((h) => h === OWN),
  [...hosts].filter((h) => h !== OWN).join(" ") || "none");
/*
 * Three layers, three meanings, and a selection that answers narrowly.
 *
 * A place is surveyed -- the record says the convict was there. A district's
 * position is an inference, the centroid of the places within it. They are
 * different kinds of claim and must not share a mark, which is why both counts
 * are checked rather than one total.
 *
 * Choosing a district then leaves only that district's places on the map.
 * Dimming the rest was built first and rejected on sight: at this scale a wash
 * of everywhere else is the answer with noise over it. What was set aside is
 * still reported, in the counts and in the scrubber -- just not drawn.
 */
const marks = () =>
  page.evaluate(() => {
    const viewer = window.__atlasGlobe;
    const drawn = viewer.entities.values.filter((e) => e.billboard);
    const kind = (e) => String(e.id).split(":")[0];
    return {
      total: drawn.length,
      places: drawn.filter((e) => kind(e) === "place").length,
      districts: drawn.filter((e) => kind(e) === "district").length,
    };
  });

const atRest = await marks();
check("places and districts are separate layers",
  atRest.places > 0 && atRest.districts > 0,
  `${atRest.places} places, ${atRest.districts} districts`);

await page.locator("aside").getByText(DISTRICT, { exact: true }).first().click();
await page.waitForTimeout(7000);
const chosen = await marks();
await page.screenshot({ path: `${SHOTS}/globe-district.png` });

check("choosing a district narrows the map to it",
  chosen.total > 0 && chosen.total < atRest.total * 0.3,
  `${atRest.total} marks -> ${chosen.total}`);

/*
 * And not for a single frame on load.
 *
 * The rule was right and still ran too late: answering on camera moves left a
 * window where the marks existed, the camera had long since settled, and
 * nothing had asked the question, so far-side pins flashed over the map
 * for a moment and then went. A check of the settled state cannot see that,
 * which is why this one reloads and samples hard from the first frame.
 */
await page.reload();
await page.waitForSelector("canvas", { timeout: 60_000 });
let worstFrame = 0;
for (let i = 0; i < 40; i++) {
  const bad = await page.evaluate(() => {
    const viewer = window.__atlasGlobe;
    if (!viewer) return 0;
    const now = viewer.clock.currentTime;
    const ellipsoid = viewer.scene.globe.ellipsoid;
    const eye = viewer.camera.positionWC;
    let shown = 0;
    for (const entity of viewer.entities.values) {
      if (!entity.billboard) continue;
      const at = entity.position?.getValue(now);
      if (!at) continue;
      const normal = ellipsoid.geodeticSurfaceNormal(at, {});
      const towards =
        normal.x * (eye.x - at.x) + normal.y * (eye.y - at.y) + normal.z * (eye.z - at.z);
      if (towards < 0 && (entity.billboard.show?.getValue?.(now) ?? true)) shown++;
    }
    return shown;
  }).catch(() => 0);
  worstFrame = Math.max(worstFrame, bad);
  await page.waitForTimeout(120);
}
check("and not for a frame on load", worstFrame === 0,
  `worst frame showed ${worstFrame} marks through the Earth`);

check("no console errors", errors.length === 0, errors.slice(0, 2).join(" | "));
/**
 * There is an island, in an ocean, and it is not flat.
 *
 * A globe with no ground is one colour across the whole pane, which is what
 * shipped twice. A silhouette is two. Shaded relief is hundreds -- so the
 * count of distinct shades is what separates "terrain is drawn" from "terrain
 * loaded and nothing shows", which is the exact failure this had.
 */
check("land in an ocean", census.notSea > 0.05 && census.notSea < 0.6,
  `${Math.round(census.notSea * 100)}% of the frame is not open sea`);
check("the land is shaded", census.shades > 200, `${census.shades} distinct shades`);

await browser.close();
process.exit(failures ? 1 : 0);
