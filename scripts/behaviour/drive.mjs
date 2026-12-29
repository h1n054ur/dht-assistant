/**
 * Drive the interface the way a person does, and record what it did.
 *
 *   node scripts/behaviour/drive.mjs            # all scenarios
 *
 * Frames land in /tmp/shots/behaviour/ so the run can also be looked at.
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.ATLAS_URL;
const EMAIL = process.env.ATLAS_EMAIL;
const PASSWORD = process.env.ATLAS_PASSWORD;
const SHOTS = "/tmp/shots/behaviour";

// Set fixture values for the local dataset before running these scenarios.
const FIXTURE_KEYS = [
  "WORKSPACE", "UPLOAD_WORKSPACE", "UPLOAD_WORKSPACE_NAME",
  "MAGISTRATE", "SEARCH_TYPO", "SEARCH_NAME", "ENTITY_ID", "ENTITY_NAME",
  "ENTITY_CASELOAD", "UPLOAD_SEARCH", "UPLOAD_MAGISTRATE",
];
const fixture = Object.fromEntries(FIXTURE_KEYS.map((key) => [key, process.env[`ATLAS_${key}`]]));
if (!BASE || !EMAIL || !PASSWORD || FIXTURE_KEYS.some((key) => !fixture[key])) {
  console.error("set ATLAS_URL, ATLAS_EMAIL, ATLAS_PASSWORD and the ATLAS_ fixture variables listed in this script");
  process.exit(2);
}
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(BASE).hostname)) {
  console.error("ATLAS_URL must point to a local development server");
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

/** What the interface is showing, from the reader's point of view. */
const SNAPSHOT = () => {
  const entities = window.__atlasGlobe?.entities.values ?? [];
  const text = document.body.innerText;
  return {
    url: location.search.replace("?", ""),
    offences: (text.match(/([\d,]+)\s*offences/) || [])[1] ?? null,
    marks: entities.filter((e) => e.id.startsWith("place:")).length,
    benchMarks: entities.filter((e) => e.id.startsWith("district:")).length,
  };
};

async function signIn(page) {
  await page.goto(`${BASE}/sign-in`);
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => window.__atlasGlobe?.entities.values.length > 0);
}

async function useWorkspace(page, id) {
  await page.evaluate(async (id) => {
    await fetch("/api/auth/organization/set-active", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: id }),
    });
  }, id);
  await page.goto(`${BASE}/`);
  await page.waitForTimeout(7000);
}

const problems = [];
const check = (ok, message) => {
  if (!ok) problems.push(message);
  console.log(`    ${ok ? "ok  " : "FAIL"}  ${message}`);
};

const SCENARIOS = {
  /** Selecting in each list must change the map, not just the panel. */
  async selection(page) {
    await useWorkspace(page, fixture.UPLOAD_WORKSPACE);
    const rest = await page.evaluate(SNAPSHOT);

    await page.locator("button", { hasText: fixture.MAGISTRATE }).first().click();
    await page.waitForTimeout(5000);
    const magistrate = await page.evaluate(SNAPSHOT);
    console.log("    magistrate:", magistrate.url, "| benches", magistrate.benchMarks);
    check(magistrate.benchMarks > 0, "a magistrate lifts benches");
    check(magistrate.offences !== rest.offences, "the header answers the selection");

    await page.locator("button", { hasText: fixture.MAGISTRATE }).first().click();
    await page.waitForTimeout(4000);
    const cleared = await page.evaluate(SNAPSHOT);
    check(cleared.offences === rest.offences, "deselecting restores the totals");
  },

  /** Switching workspace must change everything, without a reload. */
  async workspace(page) {
    await useWorkspace(page, fixture.WORKSPACE);
    const dht = await page.evaluate(SNAPSHOT);
    await page.click('button[aria-label="Switch workspace"]');
    await page.waitForTimeout(700);
    await page.locator("button", { hasText: fixture.UPLOAD_WORKSPACE_NAME }).click();
    await page.waitForTimeout(9000);
    const dummy = await page.evaluate(SNAPSHOT);
    console.log(`    ${dht.offences} -> ${dummy.offences}`);
    check(dht.offences !== dummy.offences, "the header follows the workspace");
    check(dummy.marks > 0, "the map redraws for the new workspace");
  },

  /** Search must find a misspelled name and reach its page. */
  async search(page) {
    await useWorkspace(page, fixture.WORKSPACE);
    await page.keyboard.press("/");
    await page.waitForTimeout(600);
    await page.keyboard.type(fixture.SEARCH_TYPO, { delay: 60 });
    await page.waitForTimeout(2500);

    const groups = await page.locator('[role="dialog"] h2').allInnerTexts().catch(() => []);
    const options = await page.locator('[role="option"]').allInnerTexts().catch(() => []);
    console.log("    groups:", groups.join(" / ") || "(none)");
    check(options.length > 0, "a misspelled name still finds somebody");
    check(
      options.join(" ").includes(fixture.SEARCH_NAME),
      "the right person is among the results",
    );

    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(2000);
    const preview = await page.locator('[role="dialog"] dl').innerText().catch(() => "");
    check(preview.length > 0, "the highlighted result is described beside the list");
    await page.screenshot({ path: `${SHOTS}/search.png` });

    await page.keyboard.press("Enter");
    await page.waitForTimeout(4000);
    check(page.url().includes("/entity/"), "choosing a result opens its page");
  },

  /** A magistrate's page carries the things only a page can carry. */
  async entity(page) {
    await page.goto(`${BASE}/entity/magistrate/${encodeURIComponent(fixture.ENTITY_ID)}`);
    await page.waitForTimeout(5000);
    const text = await page.locator("body").innerText();
    console.log("    ", text.split("\n").filter(Boolean).slice(1, 4).join(" | ").slice(0, 100));
    check(text.includes(fixture.ENTITY_NAME), "the person is named");
    check(text.includes(fixture.ENTITY_CASELOAD), "the expected caseload is shown");
    check(/Sitting in the same district/i.test(text), "the page lists peers in the same district");
    await page.screenshot({ path: `${SHOTS}/entity.png`, fullPage: true });

    await page.locator('button:has-text("Show on the map")').click();
    await page.waitForTimeout(5000);
    check(new URL(page.url()).searchParams.get("magistrate") === fixture.ENTITY_ID, "the page hands back to the map");
  },

  /** The index is an ordering, which is the thing a map cannot draw. */
  async index(page) {
    await page.goto(`${BASE}/browse`);
    await page.waitForTimeout(5000);
    const first = await page.locator("tbody tr").first().innerText().catch(() => "");
    console.log("    top:", first.replace(/\n/g, " | ").slice(0, 90));
    check(first.includes(fixture.SEARCH_NAME), "ordered by caseload, the busiest magistrate leads");
    const total = await page.locator("body").innerText();
    check(/appear in no offence/i.test(total), "it says what it excludes");

    await page.locator('button:has-text("Convicts")').first().click();
    await page.waitForTimeout(4000);
    const convict = await page.locator("tbody tr").first().innerText().catch(() => "");
    check(convict.length > 0 && !convict.includes(fixture.SEARCH_NAME), "the tab changes what is listed");
    await page.screenshot({ path: `${SHOTS}/index.png` });

    await page.locator("tbody tr a").first().click();
    await page.waitForTimeout(4000);
    check(page.url().includes("/entity/"), "a row opens its entity page");
  },

  /** Every number must reach the records that produced it. */
  async records(page) {
    await useWorkspace(page, fixture.WORKSPACE);
    await page.locator('button:has-text("offences")').first().click();
    await page.waitForTimeout(5000);
    const drawer = await page.locator("body").innerText();
    check(/CON\d|source|reference/i.test(drawer), "a record shows its archival reference");
    await page.screenshot({ path: `${SHOTS}/records.png` });
  },

  /** A workspace holding an upload answers the same questions. */
  async uploaded(page) {
    await useWorkspace(page, fixture.UPLOAD_WORKSPACE);
    const state = await page.evaluate(SNAPSHOT);
    check(Number(state.offences.replace(/,/g, "")) > 0, "an uploaded dataset reaches the map");
    check(state.marks > 0, "its places are drawn");

    await page.keyboard.press("/");
    await page.waitForTimeout(600);
    await page.keyboard.type(fixture.UPLOAD_SEARCH, { delay: 60 });
    await page.waitForTimeout(2500);
    const options = await page.locator('[role="option"]').allInnerTexts().catch(() => []);
    check(
      options.join(" ").includes(fixture.UPLOAD_MAGISTRATE),
      "an uploaded official is searchable, hyphen intact",
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
  },

  /** Nothing cached under one workspace may be shown under another. */
  async tenancy(page) {
    const seen = await page.evaluate(async (ids) => {
      const out = [];
      for (const id of ids) {
        await fetch("/api/auth/organization/set-active", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ organizationId: id }),
        });
        const s = await (await fetch("/api/atlas/summary?from=1803&to=1900")).json();
        const f = await (await fetch("/api/atlas/facets?from=1803&to=1900")).json();
        out.push({ events: s.events, top: f.magistrates?.[0]?.label ?? null });
      }
      return out;
    }, [fixture.WORKSPACE, fixture.UPLOAD_WORKSPACE]);
    console.log("    ", JSON.stringify(seen));
    check(seen[0].events !== seen[1].events, "each workspace counts its own record");
    check(
      seen[0].top !== seen[1].top,
      "and lists its own people",
    );
  },
};


const wanted = process.argv[2] ? [process.argv[2]] : Object.keys(SCENARIOS);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
const crashes = [];
page.on("pageerror", (e) => crashes.push(e.message.slice(0, 140)));

await signIn(page);
for (const name of wanted) {
  console.log(`\n  ${name}`);
  await SCENARIOS[name](page);
}
if (crashes.length) {
  problems.push(`${crashes.length} uncaught page errors`);
  console.log("\n  page errors:", crashes.slice(0, 3).join(" | "));
}
await browser.close();

console.log(problems.length ? `\n  ${problems.length} FAILED` : "\n  all behaviour checks pass");
process.exit(problems.length ? 1 : 0);
