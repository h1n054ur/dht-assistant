import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Ctx, Deps } from "../context";
import { closePool, createDb } from "../db";
import { atlasRoutes } from "../routes/atlas";
import { datasetRoutes } from "../routes/datasets";
import { entityRoutes } from "../routes/entity";
import { facetRoutes } from "../routes/facets";
import { searchRoutes } from "../routes/search";

if (!process.env.MIGRATE_DATABASE_URL || !process.env.DATABASE_URL) {
  throw new Error("Set both database URLs for a disposable database");
}
const owner = new pg.Pool({ connectionString: process.env.MIGRATE_DATABASE_URL });
const workspace = crypto.randomUUID();
const app = new Hono<Ctx>();
let uploads: string;

beforeAll(async () => {
  uploads = await mkdtemp(join(tmpdir(), "atlas-"));
  const deps = { db: createDb(process.env.DATABASE_URL!), env: { UPLOADS_DIR: uploads } } as Deps;
  app.use(async (c, next) => {
    c.set("workspaceId", workspace);
    await next();
  });
  app.route("/", datasetRoutes(deps)).route("/", atlasRoutes(deps)).route("/", facetRoutes(deps))
    .route("/", entityRoutes(deps));
  await owner.query("insert into organization (id, name, slug) values ($1, $1, $1)", [workspace]);
});

beforeEach(async () => {
  await owner.query("delete from datasets where workspace_id = $1", [workspace]);
});

afterAll(async () => {
  await owner.query("delete from organization where id = $1", [workspace]);
  await Promise.all([owner.end(), closePool(), rm(uploads, { recursive: true })]);
});

async function request<T = unknown>(path: string, init?: RequestInit) {
  const response = await app.request(path, init);
  expect(response.status).toBe(200);
  return response.json() as Promise<T>;
}

async function upload(rows: string) {
  const body = new FormData();
  body.set("file", new File([`place,district,lat,lon,official,year,person\n${rows}\n`], "events.csv"));
  const { datasetId } = await request<{ datasetId: string }>("/workspace/datasets", { method: "POST", body });
  return `/workspace/datasets/${datasetId}`;
}

async function importFile(path: string, kind = "event") {
  const mapping = { placeName: "place", districtName: "district", lat: "lat", lon: "lon",
    officialName: "official", year: "year", personId: "person" };
  return request(`${path}/import`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, mapping }),
  });
}

async function load(rows: string, kind = "event") {
  const path = await upload(rows);
  const result = await importFile(path, kind);
  expect(result).toMatchObject({ imported: rows.split("\n").length });
  return path;
}

const south = "Perth,Perth,-41.57,147.17,A,1840";
const north = "Perth,Perth,56.4,-3.43,B,1841";
const west = "Perth,Perth,-31.95,115.86,C,1842";

async function codeAt(kind: string, lat: number) {
  const { places } = await request<{ places: { kind: string; lat: number; code: string }[] }>("/atlas/places");
  const code = places.find(p => p.kind === kind && p.lat === lat)!.code;
  expect(code.length).toBeLessThanOrEqual(64);
  expect(code).not.toContain(",");
  return code;
}

it.each(["place", "district"])("keeps a saved %s when a namesake appears between two others", async (kind) => {
  await load(`${south}\n${north}`);
  const code = await codeAt(kind, 56.4);
  await load(`${south}\n${north}\n${west}`);
  expect(await request(`/entity/${kind}/${code}`)).toMatchObject({ entity: { yearFrom: 1841, yearTo: 1841 } });
  expect(await codeAt(kind, 56.4)).toBe(code);
});

it.each(["place", "district"])("retires the saved %s when the only site moves far away", async (kind) => {
  await load(west);
  const code = await codeAt(kind, -31.95);
  await load(north);
  if (kind === "district") {
    expect(await request(`/atlas/summary?district=${code}`)).toMatchObject({ events: 0 });
    const current = await codeAt(kind, 56.4);
    expect(await request(`/atlas/summary?district=${code},${current}`)).toMatchObject({ events: 1 });
    expect(await request(`/atlas/places?district=${code},${current}&from=1850`)).toMatchObject({ missingDistricts: [code] });
  }
  expect(await request(`/entity/${kind}/${code}`)).toEqual({ entity: null });
  expect(await request(`/atlas/mark?kind=${kind}&code=${code}`)).toEqual({ mark: null });
});

it("keeps bare names only until a location is known and leaves ambiguous events unassigned", async () => {
  const unknown = "Perth,Perth,,,D,1843";
  await load(unknown);
  const { districts } = await request<{ districts: { key: string }[] }>("/atlas/facets");
  const bare = districts[0]!.key;
  expect(bare).toMatch(/^up-[a-f0-9]{32}$/);
  expect(await request(`/entity/place/${bare}`)).toMatchObject({ entity: { events: 1 } });
  expect(await request(`/atlas/places?district=${bare}`)).toMatchObject({ places: [], missingDistricts: [] });
  await load(`${unknown}\n${south}`);
  for (const kind of ["place", "district"]) {
    const code = await codeAt(kind, -41.57);
    expect(code).not.toBe(bare);
    expect(await request(`/entity/${kind}/${code}`)).toMatchObject({ entity: { events: 2 } });
  }
  await load(`${unknown}\n${south}\n${north}`);
  expect(await request("/atlas/summary?magistrate=D")).toMatchObject({ events: 1, placed: 0, places: 0, districts: 0 });
});

it("imports the same file concurrently without doubling rows", async () => {
  const path = await upload(`${south}\n${north}`);
  // Hold both requests at the dataset row, even on a fast database.
  const gate = await owner.connect();
  try {
    await gate.query("begin");
    await gate.query("select id from datasets where workspace_id = $1 for update", [workspace]);
    const imports = Promise.all([importFile(path), importFile(path)]);
    let waiting = 0;
    for (let i = 0; i < 100; i++) {
      const { rows } = await owner.query(`select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and usename = 'app_runtime' and wait_event_type = 'Lock'`);
      waiting = rows[0].waiting;
      if (waiting >= 2) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await gate.query("commit");
    expect(await imports).toEqual([expect.objectContaining({ imported: 2 }), expect.objectContaining({ imported: 2 })]);
    expect(waiting).toBeGreaterThanOrEqual(2);
    expect(await request("/atlas/summary")).toMatchObject({ events: 2 });
  } finally {
    gate.release(true);
  }
});

it("keeps panel matches unchanged after a header search on the same connection", async () => {
  await load("A,Amber,10,20,J,1840");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    const deps = { db: drizzle(pool) } as Deps;
    const single = new Hono<Ctx>();
    single.use(async (c, next) => {
      c.set("workspaceId", workspace);
      await next();
    });
    single.route("/", facetRoutes(deps)).route("/", searchRoutes(deps));
    // Two shared trigrams out of ten put this near miss between the thresholds.
    const panel = async () => (await single.request("/atlas/facets?qDistrict=Ample")).json();
    const before = await panel();
    expect(before).toMatchObject({ districts: [] });
    expect(await (await single.request("/search?q=Ample")).json()).toMatchObject({ hits: [{ name: "Amber" }] });
    expect(await panel()).toEqual(before);
  } finally {
    await pool.end();
  }
});

it("counts each event once across spellings of a place and district", async () => {
  await load("Zedtown,North,-42,147,A,1840\nZEDTOWN,NORTH,-42,147,B,1841");
  expect(await request("/atlas/summary")).toMatchObject({ events: 2, placed: 2, unplaced: 0, places: 1, districts: 1 });
  expect(await request("/atlas/places")).toMatchObject({ places: [{ events: 2 }, { events: 2 }] });
});

it("resolves missing coordinates only for an unambiguous name", async () => {
  await load("Zedtown,North,-42,147,A,1840\nZEDTOWN,NORTH,,,B,1841\nElsewhere,West,,,,1842");
  expect(await request("/atlas/facets")).toMatchObject({ districts: [{ count: 2 }, { count: 1 }] });
  expect(await request("/atlas/summary")).toMatchObject({ placed: 2, districts: 2 });
  expect(await request("/atlas/places")).toMatchObject({ places: [{ events: 2 }, { events: 2 }] });
});

it("keeps distant namesakes separate and leaves the ambiguous event unplaced", async () => {
  await load("Twin,North,-42,147,A,1840\nTwin,East,40,-75,B,1841\nTwin,East,,,C,1842");
  expect(await request("/atlas/summary")).toMatchObject({ places: 2, placed: 2, unplaced: 1 });
  expect(await request("/atlas/summary?magistrate=C")).toMatchObject({ events: 1, placed: 0 });
});

it("keeps nearby points together across a rounding boundary, but not a namesake far away", async () => {
  await load("Twin,N,-42.4999,147,A,1840\nTWIN,N,-42.5001,147,B,1841\nTwin,S,-42.9,147,C,1842");
  const { places } = await request<{ places: { kind: string; events: number }[] }>("/atlas/places");
  expect(places.filter(p => p.kind === "place").map(p => p.events)).toEqual([2, 1]);
  expect(await request("/atlas/summary?magistrate=A&magistrate=B")).toMatchObject({ places: 1 });
});

it("keeps a district together within two degrees and splits it beyond that distance", async () => {
  await load([
    "A,Zone,10,20,J,1840", "B,ZONE,11.99,20,J,1841", "C,Zone,14,20,J,1842",
    "A,Zone,,,K,1843",
  ].join("\n"));
  expect(await request("/atlas/summary")).toMatchObject({ events: 4, placed: 3, unplaced: 1, districts: 2 });
  expect(await request("/atlas/summary?magistrate=K")).toMatchObject({ events: 1, placed: 0, districts: 0 });
  const { steps } = await request<{ steps: { lat: number; code: string; events: number }[] }>("/atlas/journey?magistrate=J");
  expect(steps.map(s => s.events)).toEqual([2, 1]);
  expect(steps[0]!.lat).toBeCloseTo(10.995);
  expect(steps[1]!.lat).toBe(14);
  expect(steps[0]!.code).not.toBe(steps[1]!.code);
});

it("counts the full selection and label matches before limiting each list", async () => {
  await load(Array.from({ length: 321 }, (_, i) => {
    const tag = i < 305 ? "Q" : "Z";
    return `A,${tag}D${i},10,20,${tag}J${i},1840,${tag}P${i}`;
  }).join("\n"));
  const all = await request<{ convicts: unknown[]; magistrates: unknown[] }>("/atlas/facets");
  expect(all).toMatchObject({ totals: { districts: 321, magistrates: 321, convicts: 321 } });
  expect(all.convicts).toHaveLength(300);
  expect(all.magistrates).toHaveLength(300);
  expect(await request("/atlas/facets?qDistrict=QD&qMagistrate=QJ&qConvict=QP")).toMatchObject({
    totals: { districts: 305, magistrates: 305, convicts: 305 },
  });
  const selected = await request<typeof all>("/atlas/facets?convict=ZP320");
  expect(selected).toMatchObject({ totals: { districts: 1, magistrates: 1, convicts: 1 } });
  expect(selected.convicts[0]).toMatchObject({ key: "ZP320" });
  expect(await request("/atlas/facets?qConvict=absent")).toMatchObject({ totals: { convicts: 0 }, convicts: [] });
});

it("keeps commas in a name and accepts repeated choices in a link", async () => {
  await load('A,N,-42,147,"Quill, Zeno",1840\nB,N,-43,146,Zeno,1841\nC,N,-41,145,Fox,1842');
  const url = "/atlas/summary?magistrate=Quill%2C+Zeno";
  expect(await request(url)).toMatchObject({ events: 1, yearMin: 1840 });
  expect(await request(`${url}&magistrate=Fox`)).toMatchObject({ events: 2, yearMin: 1840, yearMax: 1842 });
});

it("keeps the confirmed type when another version arrives", async () => {
  const path = await load("A,N,-42,147,Fox,1840", "official");
  await upload("B,S,-43,146,Fox,1841");
  expect(await request(`${path}/mapping`)).toMatchObject({ kind: "official", proposed: false });
});
