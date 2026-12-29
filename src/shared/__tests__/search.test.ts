import { describe, expect, it } from "vitest";
import { atlasSearchSchema, EPOCH_END, EPOCH_START } from "@/shared/search";

const parse = (input: unknown) => atlasSearchSchema.parse(input);

describe("atlasSearchSchema", () => {
  it("defaults to the full epoch when nothing is supplied", () => {
    // Bounds are strings now: a window may be a year, a month or a date, and
    // the written form is the one worth sharing.
    expect(parse({})).toEqual({ from: String(EPOCH_START), to: String(EPOCH_END) });
  });

  it("coerces the numeric strings that actually arrive from a URL", () => {
    expect(parse({ from: "1830", to: "1841" })).toMatchObject({
      from: "1830",
      to: "1841",
    });
  });

  it("repairs a reversed window rather than rejecting the URL", () => {
    expect(parse({ from: 1850, to: 1820 })).toMatchObject({
      from: "1820",
      to: "1850",
    });
  });

  it("falls back to defaults for unparseable years", () => {
    expect(parse({ from: "notayear", to: "9999" })).toEqual({
      from: String(EPOCH_START),
      to: String(EPOCH_END),
    });
  });

  it("clamps years outside the dataset epoch", () => {
    // Rejected at the door rather than clamped later, so the address bar never
    // holds a window the dataset cannot contain.
    expect(parse({ from: 1500, to: 2200 })).toEqual({
      from: String(EPOCH_START),
      to: String(EPOCH_END),
    });
  });

  it("drops empty filters instead of leaving them in the URL", () => {
    expect(parse({ district: "", person: "" })).toEqual({
      from: String(EPOCH_START),
      to: String(EPOCH_END),
    });
  });

  it("keeps filters that carry a value", () => {
    expect(parse({ district: "oatlands" })).toMatchObject({
      district: ["oatlands"],
    });
  });

  it("keeps an official's surname and given name together", () => {
    expect(parse({ magistrate: "Quill, Zeno" }).magistrate).toEqual(["Quill, Zeno"]);
  });

  it("reads a facet as a set, so two districts can be compared", () => {
    expect(parse({ district: "oatlands,ross" })).toMatchObject({
      district: ["oatlands", "ross"],
    });
  });

  it("drops duplicates in a facet", () => {
    expect(parse({ district: "ross,ross,oatlands" })).toMatchObject({
      district: ["ross", "oatlands"],
    });
  });
});

describe("atlasSearchSchema unknown params", () => {
  it("carries through params the app does not own", () => {
    // The password-reset callback arrives as /reset?token=..., and a strict
    // object would drop it before the route ever saw it.
    expect(parse({ token: "abc123" })).toMatchObject({ token: "abc123" });
  });

  it("still validates the params it does own", () => {
    expect(parse({ token: "abc123", from: "notayear" })).toMatchObject({
      token: "abc123",
      from: String(EPOCH_START),
    });
  });
});

describe("the shared filter set", () => {
  it("carries every facet, so views cannot disagree about what is selected", () => {
    expect(
      parse({
        from: "1830",
        to: "1840",
        district: "oatlands",
        magistrate: "m-12",
        sentence: "Corporal Punishment",
        crime: "Offences against property",
        person: "c-9",
      }),
    ).toEqual({
      from: "1830",
      to: "1840",
      district: ["oatlands"],
      magistrate: ["m-12"],
      sentence: ["Corporal Punishment"],
      crime: ["Offences against property"],
      person: "c-9",
    });
  });

  it("accepts a month or a full date, so a window can be narrower than a year", () => {
    expect(parse({ from: "1841-03", to: "1841-06" })).toMatchObject({
      from: "1841-03", to: "1841-06",
    });
    expect(parse({ from: "1841-03-15", to: "1841-03-31" })).toMatchObject({
      from: "1841-03-15", to: "1841-03-31",
    });
  });

  it("repairs a reversed window across mixed precisions", () => {
    // "1841-06" sorts before "1841-3" as text, so the repair has to compare
    // resolved dates rather than the written forms.
    expect(parse({ from: "1841-06", to: "1841-03" })).toMatchObject({
      from: "1841-03", to: "1841-06",
    });
  });

  it("drops a filter that has been cleared rather than leaving it empty in the URL", () => {
    expect(parse({ magistrate: "", sentence: "" })).toEqual({
      from: String(EPOCH_START),
      to: String(EPOCH_END),
    });
  });
});
