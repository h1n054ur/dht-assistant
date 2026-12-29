import { describe, expect, it } from "vitest";
import { boundYear, EPOCH_END, EPOCH_START, resolveBound } from "@/shared/search";

/**
 * A bound is completed by which end of the window it is.
 *
 * "1841 to 1841" has to mean the whole year, not a zero-width window on 1
 * January -- which is what completing both ends the same way would give.
 */
describe("resolveBound", () => {
  it("opens a year at its first day and closes it at its last", () => {
    expect(resolveBound("1841", "start")).toBe("1841-01-01");
    expect(resolveBound("1841", "end")).toBe("1841-12-31");
  });

  it("does the same for a month, with the right last day", () => {
    expect(resolveBound("1841-03", "start")).toBe("1841-03-01");
    expect(resolveBound("1841-03", "end")).toBe("1841-03-31");
    expect(resolveBound("1841-02", "end")).toBe("1841-02-28");
    // 1840 is a leap year; the last day of February is not a constant.
    expect(resolveBound("1840-02", "end")).toBe("1840-02-29");
  });

  it("passes a full date through untouched", () => {
    expect(resolveBound("1841-03-15", "start")).toBe("1841-03-15");
    expect(resolveBound("1841-03-15", "end")).toBe("1841-03-15");
  });

  it("accepts a year as a number, which is how every existing link sends it", () => {
    expect(resolveBound(1841, "start")).toBe("1841-01-01");
    expect(resolveBound(1900, "end")).toBe("1900-12-31");
  });

  it("falls back to the epoch rather than rejecting nonsense", () => {
    expect(resolveBound(undefined, "start")).toBe(`${EPOCH_START}-01-01`);
    expect(resolveBound("", "end")).toBe(`${EPOCH_END}-12-31`);
    expect(resolveBound("not a date", "start")).toBe(`${EPOCH_START}-01-01`);
  });

  it("clamps a year outside the epoch", () => {
    expect(resolveBound("1500", "start")).toBe(`${EPOCH_START}-01-01`);
    expect(resolveBound("2200", "end")).toBe(`${EPOCH_END}-12-31`);
  });
});

describe("boundYear", () => {
  it("reads the year off either edge", () => {
    expect(boundYear("1841-03-15", "start")).toBe(1841);
    expect(boundYear(undefined, "start")).toBe(EPOCH_START);
    expect(boundYear(undefined, "end")).toBe(EPOCH_END);
  });
});
