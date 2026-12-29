/**
 * Every map the atlas can draw under its records.
 *
 * The proxy serves Web Mercator tiles from Tasmania's LIST. Where the LIST
 * gives no licence for a sheet, the proxy passes its tiles through without
 * storing them or using earlier copies.
 *
 * Defined once and shared: the server builds its tile routes from this list and
 * the chooser builds its menu from it, so a sheet cannot exist in one and not
 * the other. Adding one is a row.
 *
 * `deepest` is the service's own last zoom level. Asking past it is a 404 for
 * every tile; stopping short of it wastes detail somebody surveyed.
 * `shallowest` is a judgement: above it a sheet is a smear across the island
 * and the plain coastline reads better.
 *
 * © State of Tasmania, credited wherever a sheet is drawn.
 */
export interface Sheet {
  /** Both the URL prefix and the identifier in the chooser. */
  id: string;
  /** Whether the server and browser may keep a copy. */
  cache: boolean;
  /** The ArcGIS service path under `Raster/` or `Basemaps/`. */
  service: string;
  deepest: number;
  shallowest: number;
  group: "survey" | "aerial" | "reference";
  label: string;
  /** What it shows, in one line. Shown under the chooser. */
  note: string;
}

export const SHEETS: Sheet[] = [
  // ---------------------------------------------------------------------
  // The surveys. These are the maps the records were made alongside.
  // ---------------------------------------------------------------------
  {
    id: "hobart1841",
    cache: false,
    service: "Raster/SprentsBook",
    deepest: 21,
    shallowest: 8,
    group: "survey",
    label: "Hobart Town, 1841 survey",
    note: "76 street plans, individual buildings. Hobart only.",
  },
  {
    id: "grants",
    cache: false,
    service: "Raster/TownGrantCharts",
    deepest: 18,
    shallowest: 6,
    group: "survey",
    label: "Town grant charts — whole island",
    note: "Who was granted which ground, at town scale.",
  },
  {
    id: "counties",
    cache: false,
    service: "Raster/LandDistrictChart",
    deepest: 16,
    shallowest: 5,
    group: "survey",
    label: "County charts — whole island",
    note: "The same, by county.",
  },

  // ---------------------------------------------------------------------
  // Aerial photography, oldest first. Later than the convict period, and
  // the right ground for asking what became of a place -- a probation
  // station in 1946 is still legible; in 2024 it is often a paddock.
  // ---------------------------------------------------------------------
  {
    id: "air-historic",
    cache: false,
    service: "Raster/HistoricAerialPhoto",
    deepest: 23,
    shallowest: 8,
    group: "aerial",
    label: "Historic aerial photography",
    note: "Years not stated by the service.",
  },
  { id: "air-1941", cache: true, service: "Raster/AerialPhoto1941_50", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 1941–50", note: "The earliest statewide aerial series." },
  { id: "air-1951", cache: true, service: "Raster/AerialPhoto1951_60", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 1951–60", note: "Coverage varies: one decade may not have flown what another did." },
  { id: "air-1961", cache: true, service: "Raster/AerialPhoto1961_70", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 1961–70", note: "" },
  { id: "air-1971", cache: true, service: "Raster/AerialPhoto1971_80", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 1971–80", note: "" },
  { id: "air-1981", cache: true, service: "Raster/AerialPhoto1981_90", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 1981–90", note: "" },
  { id: "air-1991", cache: true, service: "Raster/AerialPhoto1991_2000", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 1991–2000", note: "" },
  { id: "air-2015", cache: true, service: "Raster/AerialPhoto2015_16", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 2015–16", note: "" },
  { id: "air-2016", cache: true, service: "Raster/AerialPhoto2016_17", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 2016–17", note: "" },
  { id: "air-2018", cache: true, service: "Raster/AerialPhoto2018_19", deepest: 19, shallowest: 8, group: "aerial", label: "Aerial photography, 2018–19", note: "" },
  { id: "air-2024", cache: true, service: "Basemaps/AerialPhoto2024", deepest: 23, shallowest: 8, group: "aerial", label: "Aerial photography, 2023–24", note: "The finest modern imagery." },
  { id: "air-2026", cache: true, service: "Basemaps/AerialPhoto2026", deepest: 20, shallowest: 8, group: "aerial", label: "Aerial photography, 2025–26", note: "The most recent." },

  // ---------------------------------------------------------------------
  // Modern reference. Not evidence about the past -- a way of finding your
  // bearings, and of reading a name onto ground the old sheets leave bare.
  // ---------------------------------------------------------------------
  { id: "topo", cache: true, service: "Basemaps/Topographic", deepest: 18, shallowest: 5, group: "reference", label: "Topographic", note: "The modern topographic map." },
  { id: "topo-grey", cache: true, service: "Basemaps/TopographicGrayScale", deepest: 18, shallowest: 5, group: "reference", label: "Topographic, grey", note: "Muted, so marks stay legible." },
  { id: "labels", cache: false, service: "Basemaps/LabelsBasemap", deepest: 19, shallowest: 5, group: "reference", label: "Place names only", note: "Names over whatever else is drawn." },
  { id: "tasmap25", cache: true, service: "Basemaps/Tasmap25K", deepest: 16, shallowest: 8, group: "reference", label: "TASMAP 1:25 000", note: "Tracks, ruins and huts, named." },
  { id: "tasmap100", cache: true, service: "Basemaps/Tasmap100K", deepest: 15, shallowest: 5, group: "reference", label: "TASMAP 1:100 000", note: "" },
  { id: "tasmap250", cache: true, service: "Basemaps/Tasmap250K", deepest: 15, shallowest: 4, group: "reference", label: "TASMAP 1:250 000", note: "" },
  { id: "simple", cache: true, service: "Basemaps/SimpleBasemap", deepest: 18, shallowest: 4, group: "reference", label: "Simple", note: "Plain, from vector data." },
  { id: "hillshade", cache: true, service: "Basemaps/HillshadeGrey", deepest: 18, shallowest: 4, group: "reference", label: "Hillshade", note: "Tasmania's own 30m relief." },
  { id: "streets", cache: false, service: "Raster/TTSA", deepest: 17, shallowest: 10, group: "reference", label: "Towns street atlas", note: "Streets of the towns, 1:15 000." },
];

export const SHEET_IDS = SHEETS.map((sheet) => sheet.id);
export type SheetId = (typeof SHEET_IDS)[number];

/**
 * Google's photorealistic globe, which is a ground but not a sheet.
 *
 * It sits in the same chooser because it answers the same question -- what is
 * under these records -- and a reader should not have to learn two controls to
 * ask it. Everything else there is a flat survey drawn over our own relief and
 * fetched through our own proxy. This one replaces the ground entirely with a
 * textured mesh the browser fetches from Google, because their terms do not
 * let us serve it. So it is a separate identifier rather than a row in the
 * table above: nothing about the tile plumbing applies to it.
 */
export const PHOTOREAL = "photoreal";
export type GroundChoice = SheetId | typeof PHOTOREAL;
