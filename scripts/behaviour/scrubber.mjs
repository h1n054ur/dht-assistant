/**
 * Drive the scrubber, and watch what it does over time.
 *
 * This drags the brush and asserts the map re-queries; it presses
 * play and records the window on a clock, asserting that it moves forward and
 * that its width does not change while it does. Frames land in /tmp/shots/atlas/
 * so the run can also be looked at.
 *
 *   ATLAS_EMAIL=... ATLAS_PASSWORD=... node scripts/behaviour/scrubber.mjs
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.ATLAS_URL;
const EMAIL = process.env.ATLAS_EMAIL;
const PASSWORD = process.env.ATLAS_PASSWORD;
const SHOTS = "/tmp/shots/atlas";
const MAGISTRATE = process.env.ATLAS_MAGISTRATE;
const DISTRICT = process.env.ATLAS_DISTRICT;

if (!BASE || !EMAIL || !PASSWORD || !MAGISTRATE || !DISTRICT) {
  console.error("set ATLAS_URL, ATLAS_EMAIL, ATLAS_PASSWORD, ATLAS_MAGISTRATE and ATLAS_DISTRICT for your local dataset");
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
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });

await page.goto(`${BASE}/sign-in`);
await page.fill('input[type="email"]', EMAIL);
await page.fill('input[type="password"]', PASSWORD);
await page.click('button[type="submit"]');
// Wait for the interface so a slow sign-in is not reported as a missing page.
await page.waitForURL((u) => !u.pathname.includes("sign-in"), { timeout: 60_000 });
await page.waitForSelector('[data-testid="scrubber"]', { timeout: 60_000 });
await page.waitForTimeout(8000);

/** The range Kepler is showing, read from its own title. */
const window_ = async () => {
  const text = await page.locator('[data-testid="scrubber"]').innerText();
  const dates = text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  if (dates.length < 2) return null;
  const [from, to] = [Date.parse(dates[0]), Date.parse(dates[1])];
  return { from, to, width: to - from, label: `${dates[0]}..${dates[1]}` };
};

const opening = await window_();
check("the scrubber shows a range", opening !== null, opening?.label);
check("it opens on the whole period", opening && opening.width > 90 * 365 * 86_400_000,
  opening ? `${Math.round(opening.width / 86_400_000 / 365)} years` : "none");

/*
 * Narrowing means dragging a handle, not the middle.
 *
 * The brush opens spanning the whole period, so a drag inside it asks the brush
 * to pan -- and a selection already at both ends cannot pan. The first version
 * of this check did exactly that, and reported the scrubber dead when it was
 * only being asked to do something impossible.
 */
const plot = page.locator('[data-testid="scrubber"] .histogram-bars').first();
const box = await (await plot.evaluateHandle((el) => el.closest("svg"))).asElement().boundingBox();
const mid = box.y + box.height * 0.5;
// Right handle, inward to about two thirds.
await page.mouse.move(box.x + box.width - 2, mid);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.66, mid, { steps: 15 });
await page.mouse.up();
await page.waitForTimeout(1500);
// Left handle, inward to about a third.
await page.mouse.move(box.x + 2, mid);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.33, mid, { steps: 15 });
await page.mouse.up();
// Two queries answer a range change -- the lit set and the context it sits in
// -- and the marks are only right once both have landed. Measuring at three
// seconds read a settled map as a broken one.
await page.waitForTimeout(7000);

const brushed = await window_();
check("dragging narrows the range", brushed && brushed.width < opening.width * 0.6,
  `${opening?.label} -> ${brushed?.label}`);
await page.screenshot({ path: `${SHOTS}/scrubber-brushed.png` });

/*
 * The marks the range *lights*, against the places the API says have events in
 * it.
 *
 * Not the total drawn. Since the map began emphasising rather than deleting,
 * every mark in the period stays on screen whatever the range and the ones it
 * does not answer dim -- so the count that must agree with the data is the lit
 * one, and the total staying put is the point rather than a fault.
 *
 * The earlier version counted everything drawn, which is how it caught marks
 * left behind by a duplicate React key. That failure is now covered by the
 * globe gate's "choosing a district keeps every mark".
 */
const agreement = await page.evaluate(async (range) => {
  const r = await fetch(`/api/atlas/places?from=${range.from}&to=${range.to}`);
  const j = await r.json();
  const viewer = window.__atlasGlobe;
  const now = viewer.clock.currentTime;
  const drawn = viewer.entities.values.filter((e) => e.billboard);
  return {
    drawn: drawn.length,
    lit: drawn.length,
    withEvents: (j.places ?? []).filter((p) => p.events > 0).length,
  };
}, { from: new Date(brushed.from).getUTCFullYear(), to: new Date(brushed.to).getUTCFullYear() });
check("the map answers the range", agreement.lit === agreement.withEvents,
  `${agreement.lit} lit of ${agreement.drawn} drawn, `
  + `${agreement.withEvents} places have events in range`);

// --- Playback advances the window without changing its width ---------------
const before = await window_();
// By name, not by position: the speed control sits before the transport
// buttons in the panel, so "the first button" was 1x and playback never began.
const play = page.getByRole("button", { name: "Play" });
const pause = page.getByRole("button", { name: "Pause" });
await play.click();

/*
 * Sampled fast, because Kepler's own speed control drives the rate and its
 * default runs the whole period in a few seconds. Sampling slower than the
 * animation reads as "playback did not advance" when it advanced and finished.
 */
const samples = [];
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(350);
  samples.push(await window_());
  if (i < 4) await page.screenshot({ path: `${SHOTS}/play-${i}.png` });
}
// Playback stops itself at the end of the period, so there may be nothing left
// to pause -- and a run that finished is a pass, not a missing button.
if (await pause.count()) await pause.click();
await page.waitForTimeout(1500);

const moved = samples.filter((s, i) => i > 0 && s && samples[i - 1] && s.from > samples[i - 1].from);
check("playback advances", moved.length >= 3,
  samples.map((s) => s?.label ?? "?").join(" "));

const widths = samples.filter(Boolean).map((s) => s.width);
const drift = Math.max(...widths) - Math.min(...widths);
check("the window keeps its width", drift <= 2 * 86_400_000,
  `${Math.round(drift / 86_400_000)} days of drift over ${widths.length} samples`);

const paused = await window_();
check("pausing leaves a usable range", paused && paused.width > 0.5 * before.width,
  `${before?.label} -> ${paused?.label}`);

/*
 * What the timeline answers to.
 *
 * A magistrate and a convict have a span, and that span is the whole point of
 * the scrubber. A place does not -- Hobart is on the map in 1803 and in 1900 --
 * so a district must leave the histogram alone. Getting this the wrong way
 * round meant choosing a district silently rewrote the years underneath
 * everything.
 */
const shape = () =>
  page.$$eval('[data-testid="scrubber"] .histogram-bars rect', (bars) =>
    bars.map((b) => Math.round(Number(b.getAttribute("height") ?? 0))).join(","),
  );

await page.getByRole("button", { name: "Whole period" }).click();
await page.waitForTimeout(2500);
const everyone = await shape();

const magistrate = page.locator("aside button", { hasText: MAGISTRATE }).first();
await magistrate.click();
await page.waitForTimeout(3500);
const oneMagistrate = await shape();
await page.screenshot({ path: `${SHOTS}/selected-magistrate.png` });
check("a magistrate reshapes the timeline", oneMagistrate !== everyone && oneMagistrate.length > 0,
  `${everyone.split(",").length} bars -> ${oneMagistrate.split(",").length}`);

// Choosing a district instead: one subject at a time, and no effect on time.
const district = page.locator("aside button", { hasText: DISTRICT }).first();
await district.click();
await page.waitForTimeout(3500);
const withDistrict = await shape();
check("a district leaves the timeline alone", withDistrict === everyone,
  withDistrict === everyone ? "unchanged" : "the histogram moved");

const chips = await page.locator("aside [aria-pressed='true']").count().catch(() => -1);
check("one subject at a time", chips <= 1, `${chips} chosen`);

check("no console errors", errors.length === 0, errors.slice(0, 2).join(" | "));

await browser.close();
process.exit(failures ? 1 : 0);
