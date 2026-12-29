/**
 * Follow one person, and watch the trail keep up.
 *
 * A journey is the one thing on this map that is a claim about movement rather
 * than a count, so it gets checked hardest. Three things have to be true and
 * none of them can be seen in a single frame: the trail belongs to the person
 * chosen, the head advances as the scrubber advances, and the part already
 * travelled only ever grows while it does.
 *
 *   ATLAS_EMAIL=... ATLAS_PASSWORD=... node scripts/behaviour/journey.mjs
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.ATLAS_URL;
const EMAIL = process.env.ATLAS_EMAIL;
const PASSWORD = process.env.ATLAS_PASSWORD;
const SHOTS = "/tmp/shots/atlas";
const PERSON = process.env.ATLAS_PERSON;

if (!BASE || !EMAIL || !PASSWORD || !PERSON) {
  console.error("set ATLAS_URL, ATLAS_EMAIL, ATLAS_PASSWORD and ATLAS_PERSON for your local dataset");
  process.exit(2);
}
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(BASE).hostname)) {
  console.error("ATLAS_URL must point to a local development server");
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` -- ${detail}`}`);
  if (!ok) failures++;
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });

await page.goto(`${BASE}/sign-in`);
await page.fill('input[type="email"]', EMAIL);
await page.fill('input[type="password"]', PASSWORD);
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.includes("sign-in"), { timeout: 60_000 });
await page.waitForSelector('[data-testid="scrubber"]', { timeout: 60_000 });
await page.waitForTimeout(8000);

const parts = () =>
  page.evaluate(() => {
    const viewer = window.__atlasGlobe;
    const ids = viewer.entities.values.map((e) => String(e.id));
    const head = viewer.entities.getById("journey-head");
    const now = viewer.clock.currentTime;
    const at = head?.position?.getValue(now);
    const travelled = viewer.entities.getById("journey-travelled");
    return {
      route: ids.includes("journey-route"),
      head: !!head,
      stops: ids.filter((i) => i.startsWith("journey-stop-")).length,
      // Rounded: a position is a float triple and we only care that it moved.
      at: at ? [Math.round(at.x), Math.round(at.y), Math.round(at.z)].join(",") : null,
      drawn: travelled?.polyline?.positions?.getValue(now)?.length ?? 0,
    };
  });

check("no journey before anyone is chosen", !(await parts()).route);

await page.locator("aside button", { hasText: PERSON }).first().click();
await page.waitForTimeout(6000);
const chosen = await parts();
await page.screenshot({ path: `${SHOTS}/journey.png` });

check("choosing a person draws their route", chosen.route && chosen.stops > 1,
  `${chosen.stops} stops`);
check("the route has a head", chosen.head, chosen.at ?? "no position");

/*
 * Playback, sampled. The head must move forward and the travelled line must
 * only grow -- a trail that shortens as time advances is drawing the wrong
 * end, and that is invisible in any single frame.
 */
await page.getByRole("button", { name: "Whole period" }).click();
await page.waitForTimeout(2500);
// Play from the whole period: the scrubber opens a window of its own rather
// than sitting still, which is what it used to do.
await page.getByRole("button", { name: "Play" }).click();

const seen = [];
for (let i = 0; i < 8; i++) {
  await page.waitForTimeout(400);
  seen.push(await parts());
  if (i < 3) await page.screenshot({ path: `${SHOTS}/journey-play-${i}.png` });
}
const pause = page.getByRole("button", { name: "Pause" });
if (await pause.count()) await pause.click();

const places = seen.map((s) => s.at).filter(Boolean);
check("the head moves as time runs", new Set(places).size > 1,
  `${new Set(places).size} distinct positions across ${places.length} samples`);

const lengths = seen.map((s) => s.drawn);
check("the travelled line only grows", lengths.every((n, i) => i === 0 || n >= lengths[i - 1]),
  lengths.join(" -> "));

check("the stops stay put", new Set(seen.map((s) => s.stops)).size === 1,
  seen.map((s) => s.stops).join(","));

check("no console errors", errors.length === 0, errors.slice(0, 2).join(" | "));

await browser.close();
process.exit(failures ? 1 : 0);
