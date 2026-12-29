/**
 * Where the transportation ports were.
 *
 * Uploaded voyages carry port names. The gazetteer turns those names into
 * points before a route can be drawn.
 *
 * A gazetteer rather than a geocoder: the set of ports on the convict route is
 * small, closed and historically known, and a network lookup would make
 * drawing a line depend on a third party being up. Coordinates are the modern
 * harbour to about a twentieth of a degree, which at this scale is the width
 * of the line.
 *
 * Matched case- and punctuation-insensitively, with the aliases a transcriber
 * actually wrote -- "Van Diemen's Land" for Hobart, "the Cape" for Cape Town.
 */
export interface Port {
  name: string;
  lat: number;
  lon: number;
  /** What a clerk might have written instead. */
  aliases?: string[];
}

export const PORTS: Port[] = [
  // Fictional ports for the example CSVs, with illustrative coordinates.
  { name: "Vellorin Haven", lat: 48.4, lon: -10.3 },
  { name: "Glimmer Shoal", lat: -36.1, lon: 18.6 },
  { name: "Fablewater Reach", lat: -41.7, lon: 148.7 },

  // Britain and Ireland: where the voyages began.
  { name: "Woolwich", lat: 51.49, lon: 0.069 },
  { name: "Sheerness", lat: 51.441, lon: 0.76 },
  { name: "Portsmouth", lat: 50.799, lon: -1.091, aliases: ["Spithead"] },
  { name: "Plymouth", lat: 50.368, lon: -4.143, aliases: ["Devonport"] },
  { name: "London", lat: 51.505, lon: -0.075, aliases: ["Deptford"] },
  { name: "Falmouth", lat: 50.153, lon: -5.066 },
  { name: "Cork", lat: 51.898, lon: -8.475, aliases: ["Cove of Cork", "Queenstown"] },
  { name: "Dublin", lat: 53.349, lon: -6.26, aliases: ["Kingstown"] },

  // The Atlantic calls: water, and a chance to land the sick.
  { name: "Madeira", lat: 32.65, lon: -16.908, aliases: ["Funchal"] },
  { name: "Tenerife", lat: 28.468, lon: -16.254, aliases: ["Santa Cruz", "Teneriffe"] },
  { name: "Santiago", lat: 14.918, lon: -23.509, aliases: ["St Jago", "Cape Verde"] },
  { name: "Rio de Janeiro", lat: -22.906, lon: -43.172, aliases: ["Rio"] },
  { name: "Cape Town", lat: -33.918, lon: 18.423, aliases: ["The Cape", "Cape of Good Hope", "Simon's Bay"] },

  // The colonies.
  { name: "Hobart Town", lat: -42.882, lon: 147.327, aliases: ["Hobart", "Van Diemen's Land"] },
  { name: "Launceston", lat: -41.434, lon: 147.138 },
  { name: "Sydney", lat: -33.861, lon: 151.21, aliases: ["Port Jackson", "New South Wales"] },
  { name: "Port Phillip", lat: -37.867, lon: 144.976, aliases: ["Melbourne"] },
  { name: "Norfolk Island", lat: -29.041, lon: 167.954 },
  { name: "Moreton Bay", lat: -27.394, lon: 153.17 },
  { name: "Twofold Bay", lat: -37.077, lon: 149.902, aliases: ["Eden"] },
  { name: "Swan River", lat: -32.053, lon: 115.744, aliases: ["Fremantle"] },
];

/**
 * Punctuation and case are transcription noise, not identity.
 *
 * Apostrophes are removed rather than treated as separators: "Van Diemen's
 * Land" and "Van Diemens Land" are one place, and splitting on the apostrophe
 * makes them two.
 */
const normalise = (value: string) =>
  value.toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const INDEX = new Map<string, Port>();
for (const port of PORTS) {
  INDEX.set(normalise(port.name), port);
  for (const alias of port.aliases ?? []) INDEX.set(normalise(alias), port);
}

/** The port, or null. Null is a reportable fact, not an error to swallow. */
export function findPort(name: string | null | undefined): Port | null {
  if (!name) return null;
  return INDEX.get(normalise(name)) ?? null;
}
