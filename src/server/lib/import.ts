/**
 * Turning an uploaded file into rows the atlas can read.
 *
 * - **Mapping.** A CSV of unnamed columns is a file. Which one holds a date is
 *   not a thing to guess silently, so it is proposed, shown, and confirmed.
 * - **Quarantine.** Record the row, column, value and reason for each bad
 *   cell and import the good rows.
 * - **Partial dates survive.** A record that says only "1841" must stay 1841
 *   and must not become 1 January 1841 -- a claim the source never made, which
 *   would put a person somewhere on a day nobody recorded.
 */

/** What a column can be mapped to: the shape the atlas reads. */
export const FIELDS = [
  "personId", "personName", "date", "year", "placeName", "lat", "lon",
  "districtName", "officialName", "description", "sourceRef",
] as const;

export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, string>>;

/**
 * What a file is.
 *
 * A record arrives as several related files. They share one table because they
 * share most of their shape, and this is the part that differs: which fields
 * are on offer, and what the rows mean once imported.
 *
 * `event` covers anything that happened somewhere on a date -- a British
 * trial as readily as a Tasmanian offence, which is what lets a trial appear
 * on the map without the map learning a second kind of thing.
 */
export const KINDS = ["event", "person", "official", "voyage", "journey"] as const;
export type Kind = (typeof KINDS)[number];

/** Which fields are worth offering for each kind. */
export const FIELDS_FOR: Record<Kind, readonly Field[]> = {
  event: FIELDS,
  // A person is a name and where they came from; they do not happen anywhere.
  person: ["personId", "personName", "placeName", "year", "description", "sourceRef"],
  // An official is a name, a post, and where they held it before this one.
  official: ["personId", "personName", "placeName", "year", "description", "sourceRef"],
  /**
   * A voyage is a ship and an ordered list of ports.
   *
   * `description` takes the route -- the semicolon-separated calls -- because
   * that is the field the atlas resolves against the port gazetteer. `date` is
   * the departure, which is when the voyage is on the timeline.
   */
  voyage: ["personId", "personName", "date", "year", "placeName", "description", "sourceRef"],
  /**
   * Who sailed on which ship.
   *
   * A link table, and the only thing that makes a voyage belong to a person:
   * without it, following one convict drew every ship in the record.
   * `description` carries the voyage id, because that is the field that
   * survives every kind unchanged.
   */
  journey: ["personId", "description", "date", "year"],
};

/**
 * Guess what a file is from its columns.
 *
 * A file naming ships and ports is not a file of offences, and asking is one
 * question more than necessary when the columns already say. Confirmed rather
 * than trusted, like the mapping itself.
 */
export function proposeKind(columns: string[], filename = ""): Kind {
  const all = `${filename} ${columns.join(" ")}`.toLowerCase();
  // A file naming ships and ports is not a file of offences.
  // A link table names both ends and describes neither.
  if (/voyage/.test(all) && /person|convict/.test(all) && !/route|ship.?name/.test(all)) {
    return "journey";
  }
  if (/voyage|ship/.test(all) && /route|departure|arrival|port/.test(all)) return "voyage";
  if (/\bofficial|magistrate|justice|bench\b/.test(all) && /position|jurisdiction|appointed/.test(all)) {
    return "official";
  }
  if (/birth|trade|religion|literacy|gender/.test(all) && !/offence|offense|trial/.test(all)) {
    return "person";
  }
  return "event";
}

/**
 * Guess a mapping from column names, to be confirmed rather than trusted.
 *
 * Deliberately loose: a wrong guess a person corrects costs nothing, a missing
 * guess they have to hunt for costs attention.
 */
const HINTS: Array<[Field, RegExp]> = [
  ["personId", /convict.?id|person.?id|official.?id/i],
  ["personName", /^name$|name.*(given|family|full)|person.?name|convict.?name|official.?name/i],
  ["date", /date(?!.*(day|month|year))|occurred|\bwhen\b/i],
  ["year", /year/i],
  ["placeName", /^place$|place(?!.*(type|code))|location(?!.*district)|station|site|port|jurisdiction/i],
  // Anchored, because these are short words that hide inside longer ones:
  // "colony" contains "lon" and matched the longitude pattern, so every
  // voyage's arrival colony was read as a coordinate and every row was
  // quarantined for it. "latest" and "relation" are the same trap for "lat".
  ["lat", /\blat\b|\blatitude\b/i],
  ["lon", /\blon\b|\blng\b|\blongitude\b/i],
  ["districtName", /district|county|region|parish/i],
  ["officialName", /magistrate|official|judge|justice|bench/i],
  ["description", /offence|offense|crime|charge|description|remarks|position|role|trade/i],
  ["sourceRef", /source|reference|citation|\bref\b/i],
];

export function proposeMapping(columns: string[]): Mapping {
  const mapping: Mapping = {};
  for (const [field, pattern] of HINTS) {
    const taken = new Set(Object.values(mapping));
    const found = columns.find((c) => pattern.test(c) && !taken.has(c));
    if (found) mapping[field] = found;
  }
  return mapping;
}

export interface CellError {
  rowNumber: number;
  column: string;
  value: string | null;
  reason: string;
}

export interface ImportedRow {
  rowNumber: number;
  personId: string | null;
  personName: string | null;
  year: number | null;
  occurredOn: string | null;
  placeName: string | null;
  lat: number | null;
  lon: number | null;
  districtName: string | null;
  officialName: string | null;
  description: string | null;
  sourceRef: string | null;
  extra: Record<string, string>;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * A date, and how much of one it is.
 *
 * The year comes back always; a full date only when the source gave one, so
 * "1841" and "3 March 1841" stay distinguishable. An impossible date such as
 * 29 February 1837 yields the year and no date rather than aborting.
 */
export function readDate(raw: string): {
  year: number | null;
  date: string | null;
  bad: boolean;
} {
  const value = raw.trim();
  if (!value) return { year: null, date: null, bad: false };

  const build = (y: number, mo: number, d: number) => {
    // Round-trip through Date: the constructor rolls 31 April forward to 1 May
    // rather than failing, so a changed component means the date never existed.
    const probe = new Date(Date.UTC(y, mo - 1, d));
    const real =
      probe.getUTCFullYear() === y &&
      probe.getUTCMonth() === mo - 1 &&
      probe.getUTCDate() === d;
    return real
      ? {
          year: y,
          date: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
          bad: false,
        }
      : { year: y, date: null, bad: true };
  };

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (iso) return build(+iso[1]!, +iso[2]!, +iso[3]!);

  const dmy = /^(\d{1,2})[/\s-]([A-Za-z]+|\d{1,2})[/\s-](\d{4})$/.exec(value);
  if (dmy) {
    const raw2 = dmy[2]!;
    const month = /^\d+$/.test(raw2) ? +raw2 : MONTHS[raw2.slice(0, 3).toLowerCase()];
    if (!month) return { year: +dmy[3]!, date: null, bad: true };
    return build(+dmy[3]!, month, +dmy[1]!);
  }

  // A year alone is a complete answer to "when", only a less precise one.
  const yearOnly = /^(\d{4})$/.exec(value);
  if (yearOnly) return { year: +yearOnly[1]!, date: null, bad: false };

  return { year: null, date: null, bad: true };
}

/** Every row of a CSV, with quoted fields and embedded newlines respected. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ",") { row.push(cell); cell = ""; continue; }
    if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; continue; }
    if (ch !== "\r") cell += ch;
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

const asNumber = (raw: string) => {
  const value = Number(raw.trim());
  return Number.isFinite(value) ? value : null;
};

/**
 * Apply a mapping to parsed rows.
 *
 * Never throws. Anything unreadable becomes a quarantined cell and the rest of
 * the row still imports: a row with a bad date and a good place is still
 * evidence that somebody was at that place.
 */
export function applyMapping(
  rows: string[][],
  columns: string[],
  mapping: Mapping,
  hasHeader: boolean,
): { rows: ImportedRow[]; errors: CellError[] } {
  const index = new Map(columns.map((name, i) => [name, i]));
  const claimed = new Set(Object.values(mapping));
  const body = hasHeader ? rows.slice(1) : rows;
  const out: ImportedRow[] = [];
  const errors: CellError[] = [];

  body.forEach((cells, i) => {
    const rowNumber = i + 1 + (hasHeader ? 1 : 0);
    const read = (field: Field) => {
      const column = mapping[field];
      if (!column) return "";
      const at = index.get(column);
      return at === undefined ? "" : (cells[at] ?? "").trim();
    };

    let year: number | null = null;
    let occurredOn: string | null = null;

    const rawDate = read("date");
    if (rawDate) {
      const parsed = readDate(rawDate);
      year = parsed.year;
      occurredOn = parsed.date;
      if (parsed.bad) {
        errors.push({
          rowNumber,
          column: mapping.date!,
          value: rawDate,
          reason: parsed.year
            ? "no such date; the year was kept"
            : "could not be read as a date",
        });
      }
    }

    // An explicit year column fills in where a date could not be read, so a
    // source carrying both a broken date and a good year loses neither.
    const rawYear = read("year");
    if (rawYear && year === null) {
      const value = asNumber(rawYear);
      if (value === null || value < 1000 || value > 2200) {
        errors.push({
          rowNumber, column: mapping.year!, value: rawYear, reason: "not a year",
        });
      } else year = value;
    }

    const readCoord = (field: "lat" | "lon", min: number, max: number) => {
      const raw = read(field);
      if (!raw) return null;
      const value = asNumber(raw);
      if (value === null || value < min || value > max) {
        errors.push({
          rowNumber, column: mapping[field]!, value: raw,
          reason: `outside the possible range for ${field}`,
        });
        return null;
      }
      return value;
    };

    // Unmapped columns are kept: a later mapping change cannot recover what an
    // import threw away.
    const extra: Record<string, string> = {};
    columns.forEach((name, at) => {
      if (claimed.has(name)) return;
      const value = (cells[at] ?? "").trim();
      if (value) extra[name] = value;
    });

    out.push({
      rowNumber,
      personId: read("personId") || null,
      personName: read("personName") || null,
      year,
      occurredOn,
      placeName: read("placeName") || null,
      lat: readCoord("lat", -90, 90),
      lon: readCoord("lon", -180, 180),
      districtName: read("districtName") || null,
      officialName: read("officialName") || null,
      description: read("description") || null,
      sourceRef: read("sourceRef") || null,
      extra,
    });
  });

  return { rows: out, errors };
}
