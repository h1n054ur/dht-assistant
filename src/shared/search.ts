import { z } from "zod";

/**
 * The outer bound of the scrubber.
 *
 * Include events after the end of transportation.
 */
export const EPOCH_START = 1803;
export const EPOCH_END = 1900;

/**
 * A boundary of the window, as it travels in the URL.
 *
 * A year, a month or a full date -- "1841", "1841-03", "1841-03-15". Kept as
 * written rather than normalised to a date, because the written form is the
 * one worth sharing: a link that says 1841 means the whole of it, and turning
 * that into 1841-01-01..1841-12-31 in the address bar would make the common
 * case unreadable to gain nothing.
 *
 * A hand-edited or stale URL is a normal thing to receive, so anything
 * unparseable falls back to the default rather than throwing the reader onto
 * an error page over one parameter.
 */
const bound = (fallback: number) =>
  z.coerce
    .string()
    .refine((v) => {
      const shape = /^(\d{4})(-(\d{2})(-(\d{2}))?)?$/.exec(v);
      if (!shape) return false;
      // A year outside the epoch is rejected here rather than clamped later,
      // so the address bar never holds a window the dataset cannot contain.
      const year = Number(shape[1]);
      if (year < EPOCH_START || year > EPOCH_END) return false;
      const month = shape[3] ? Number(shape[3]) : 1;
      const day = shape[5] ? Number(shape[5]) : 1;
      if (month < 1 || month > 12 || day < 1 || day > 31) return false;
      return true;
    }, "not a date in the epoch")
    .catch(String(fallback))
    .default(String(fallback));

const id = z.string().min(1).max(64).catch("").optional();

// Each choice has its own query parameter. Commas belong to the value.
const choices = z.union([z.string(), z.array(z.string())]).optional();
const unique = (parts: string[]) =>
  [...new Set(parts.map((p) => p.trim()).filter(Boolean))].slice(0, 40);
export const facetList = choices.transform((value) =>
  unique(Array.isArray(value) ? value : [value ?? ""]),
);

// Only district codes can share a comma-separated parameter. Names can contain commas.
export const districtList = choices.transform((value) =>
  unique([value ?? ""].flat().flatMap((code) => code.split(","))),
);
const list = facetList.catch([]);

/**
 * View state that every route shares. This lives in the URL rather than in a
 * store because sharing a link is the collaboration model for this tool: a
 * pasted address must reproduce the exact view, filters and viewport included.
 */
/**
 * A boundary of the time window, as the URL carries it.
 *
 * Either a year ("1841") or a full date ("1841-03-15"). A year is not padded
 * out to a date at parse time, because which date it means depends on which
 * end of the window it is: as a start it is 1 January, as an end it is 31
 * December, and one function cannot know.
 */
export type Bound = string;

const pad = (n: number) => String(n).padStart(2, "0");

/** The last day of a month, so a month-precision bound closes correctly. */
const lastDay = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/**
 * Resolve a bound to a date.
 *
 * `edge` decides how a partial value is completed: a start opens at the first
 * instant of the period it names, an end closes at the last. So "1841" as a
 * start is 1841-01-01 and as an end is 1841-12-31, and the window "1841 to
 * 1841" means the whole year rather than a single day.
 */
export function resolveBound(value: Bound | number | undefined,
                             edge: "start" | "end"): string {
  const fallback = edge === "start" ? `${EPOCH_START}-01-01` : `${EPOCH_END}-12-31`;
  if (value === undefined || value === null || value === "") return fallback;

  const text = String(value).trim();
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (full) return text;

  const month = /^(\d{4})-(\d{2})$/.exec(text);
  if (month) {
    const y = Number(month[1]), mo = Number(month[2]);
    return edge === "start"
      ? `${y}-${pad(mo)}-01`
      : `${y}-${pad(mo)}-${pad(lastDay(y, mo))}`;
  }

  const year = /^(\d{4})$/.exec(text);
  if (year) {
    const y = Math.min(Math.max(Number(year[1]), EPOCH_START), EPOCH_END);
    return edge === "start" ? `${y}-01-01` : `${y}-12-31`;
  }

  return fallback;
}

/** The year a bound falls in, for the places that still count by year. */
export function boundYear(value: Bound | number | undefined,
                          edge: "start" | "end"): number {
  return Number(resolveBound(value, edge).slice(0, 4));
}

export const atlasSearchSchema = z
  // Loose, not strict. A strict object silently drops every key it does not
  // know, which quietly ate the `token` on the password-reset callback. Params
  // this app does not own -- an auth token, a utm tag -- belong to whoever put
  // them there, so they are carried through rather than discarded.
  .looseObject({
    invitationId: z.string().optional().catch(undefined),
    /** Inclusive start of the active window: a year, month or date. */
    from: bound(EPOCH_START),
    /** Inclusive end of the active window: a year, month or date. */
    to: bound(EPOCH_END),
    /** Selected police districts, by slug. */
    district: districtList.catch([]),
    /** Selected convict or magistrate being followed, by public id. */
    person: id,
    /** Selected officials, by name. */
    magistrate: list,
    /** Selected sentence categories. */
    sentence: list,
    /** Selected crime classes. */
    crime: list,
    /** Selected people, by uploaded person id. */
    convict: list,
    /**
     * Include events without an identified official.
     *
     * Parsed by hand, not with z.coerce.boolean(): coercion follows JavaScript
     * truthiness, so the string "false" arriving from a URL becomes true. The
     * uncertainty toggle silently defaulting to on is exactly the wrong way
     * for it to fail.
     */
    unidentified: z
      .union([z.boolean(), z.string()])
      .transform((v) => (typeof v === "boolean" ? v : v === "true" || v === "1"))
      .catch(false)
      .default(false),
  })
  // A window whose end precedes its start is recoverable, so repair it rather
  // than rejecting the whole URL.
  .transform((s) => {
    // A window whose end precedes its start is recoverable, so repair it.
    // Compared as resolved dates, since "1841" and "1841-03" do not order
    // correctly as strings once months are in play.
    const swap = resolveBound(s.from, "start") > resolveBound(s.to, "end");
    const [from, to] = swap ? [s.to, s.from] : [s.from, s.to];
    return {
      ...s,
      from,
      to,
      // An empty facet is absent rather than an empty string in the URL --
      // including the uncertainty flag, which is off by default and was
      // appending `unidentified=false` to every link anyone shared.
      ...(s.district.length ? { district: s.district } : { district: undefined }),
      ...(s.person ? { person: s.person } : { person: undefined }),
      ...(s.magistrate.length ? { magistrate: s.magistrate } : { magistrate: undefined }),
      ...(s.sentence.length ? { sentence: s.sentence } : { sentence: undefined }),
      ...(s.crime.length ? { crime: s.crime } : { crime: undefined }),
      ...(s.convict.length ? { convict: s.convict } : { convict: undefined }),
      ...(s.unidentified ? { unidentified: true } : { unidentified: undefined }),
    };
  });

export type AtlasSearch = z.infer<typeof atlasSearchSchema>;
