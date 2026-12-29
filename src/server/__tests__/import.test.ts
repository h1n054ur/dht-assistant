import { describe, expect, it } from "vitest";
import { applyMapping, parseCsv, proposeMapping, readDate } from "@/server/lib/import";

/**
 * Import guarantees: a year-only value stays year-only, an
 * impossible date yields null rather than aborting the build, and bad rows are
 * quarantined with the cell and the reason rather than dropped.
 */

describe("readDate", () => {
  it("keeps a year-only value year-only rather than inventing 1 January", () => {
    // The whole point: 1841 is a real answer, and 1841-01-01 is a different,
    // false one that would place someone on a day nobody recorded.
    expect(readDate("1841")).toEqual({ year: 1841, date: null, bad: false });
  });

  it("reads a full date when the source gives one", () => {
    expect(readDate("3 March 1841")).toEqual({
      year: 1841, date: "1841-03-03", bad: false,
    });
    expect(readDate("1841-03-03").date).toBe("1841-03-03");
    expect(readDate("03/03/1841").date).toBe("1841-03-03");
  });

  it("rejects a date that never existed, keeping the year", () => {
    // 1837 is not a leap year. Date() rolls this to 1 March rather than
    // failing, which is exactly the silent corruption being guarded against.
    expect(readDate("29 February 1837")).toEqual({
      year: 1837, date: null, bad: true,
    });
    expect(readDate("31 April 1840").date).toBeNull();
  });

  it("treats an empty cell as absent, not as an error", () => {
    expect(readDate("   ")).toEqual({ year: null, date: null, bad: false });
  });

  it("reports something that is not a date at all", () => {
    expect(readDate("not a date").bad).toBe(true);
  });
});

describe("parseCsv", () => {
  it("keeps a quoted field containing commas and newlines as one cell", () => {
    // Normal in these exports: a magistrate's remarks run to several lines,
    // and splitting on newlines miscounts the rows.
    const rows = parseCsv('a,"b,1\nstill b",c\nd,e,f\n');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(["a", "b,1\nstill b", "c"]);
  });

  it("keeps a final line with no trailing newline", () => {
    expect(parseCsv("a,b\nc,d")).toHaveLength(2);
  });
});

describe("proposeMapping", () => {
  it("recognises descriptive field names", () => {
    const mapping = proposeMapping([
      "Example_PersonId",
      "Example_EventYear",
      "Example_Place",
      "Example_District",
      "Example_Official",
      "Example_Source",
    ]);
    expect(mapping.personId).toBe("Example_PersonId");
    expect(mapping.districtName).toBe("Example_District");
    expect(mapping.officialName).toBe("Example_Official");
    expect(mapping.sourceRef).toBe("Example_Source");
  });

  it("never gives one column to two fields", () => {
    const mapping = proposeMapping(["Place", "Date"]);
    const used = Object.values(mapping);
    expect(new Set(used).size).toBe(used.length);
  });
});

describe("applyMapping", () => {
  const columns = ["id", "when", "where", "lat", "lon"];
  const mapping = {
    personId: "id", date: "when", placeName: "where", lat: "lat", lon: "lon",
  };

  it("imports good rows and quarantines only the bad cell", () => {
    const rows = parseCsv(
      "id,when,where,lat,lon\n" +
      "person-1,3 March 1841,Example Place A,-42.88,147.32\n" +
      "person-2,29 February 1837,Example Place B,-41.43,147.14\n",
    );
    const result = applyMapping(rows, columns, mapping, true);

    // Both rows survive. The second keeps its year, its place and its
    // coordinates.
    expect(result.rows).toHaveLength(2);
    expect(result.rows[1]!.year).toBe(1837);
    expect(result.rows[1]!.occurredOn).toBeNull();
    expect(result.rows[1]!.placeName).toBe("Example Place B");

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      rowNumber: 3, column: "when", value: "29 February 1837",
    });
    expect(result.errors[0]!.reason).toContain("no such date");
  });

  it("quarantines a coordinate outside the possible range", () => {
    const rows = parseCsv("id,when,where,lat,lon\nperson-1,1841,Example Place,999,147.32\n");
    const result = applyMapping(rows, columns, mapping, true);
    expect(result.rows[0]!.lat).toBeNull();
    expect(result.rows[0]!.lon).toBe(147.32);
    expect(result.errors[0]!.reason).toContain("lat");
  });

  it("keeps unmapped columns rather than discarding them", () => {
    const rows = parseCsv("id,when,extra\nperson-1,1841,kept\n");
    const result = applyMapping(rows, ["id", "when", "extra"],
      { personId: "id", date: "when" }, true);
    expect(result.rows[0]!.extra).toEqual({ extra: "kept" });
  });

  it("numbers rows as a person counts lines in the file", () => {
    const rows = parseCsv("id,when\nperson-1,1841\nperson-2,1842\n");
    const result = applyMapping(rows, ["id", "when"],
      { personId: "id", date: "when" }, true);
    // Row 1 is the header, so the first data row is 2.
    expect(result.rows.map((r) => r.rowNumber)).toEqual([2, 3]);
  });
});
