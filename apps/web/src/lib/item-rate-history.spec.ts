import type { ItemRatePointDto, ItemRateSource } from "@bmp/types";
import { describe, expect, it } from "vitest";

import { filterRatePoints, formatRateTime, periodStart, summarizeRates, toChartPoints } from "./item-rate-history";

const point = (source: ItemRateSource, rate: number, date: string, party: string | null = null): ItemRatePointDto => ({
  source,
  rate,
  date,
  party,
  unit: "M",
  tenderId: null,
  tenderNumber: null,
});

const points = [
  point("VENDOR", 100, "2025-05-10T00:00:00Z", "Acme"),
  point("VENDOR", 110, "2026-11-02T00:00:00Z", "Acme"),
  point("VENDOR", 130, "2026-11-20T00:00:00Z", "Bharat"),
  point("OWN", 150, "2026-11-20T00:00:00Z"),
];

describe("filterRatePoints", () => {
  const all = new Set<ItemRateSource>(["OWN", "VENDOR", "COMPETITOR"]);
  const now = new Date("2026-11-29T00:00:00Z");

  it("narrows to a party but keeps our own rate for comparison", () => {
    const result = filterRatePoints(points, { sources: all, party: "Bharat", months: null }, now);
    expect(result.map((p) => p.rate)).toEqual([130, 150]);
  });

  it("applies the time range and source toggles", () => {
    const result = filterRatePoints(points, { sources: new Set(["VENDOR"]), party: null, months: 12 }, now);
    expect(result.map((p) => p.rate)).toEqual([110, 130]);
  });
});

describe("periods", () => {
  it("uses IST months: 20:00 UTC on 31 Oct is already November", () => {
    expect(formatRateTime(periodStart("2026-10-31T20:00:00Z", "month"), "month")).toBe("Nov 26");
  });

  it("uses April–March financial years", () => {
    expect(formatRateTime(periodStart("2026-03-15T00:00:00Z", "year"), "year")).toBe("FY 2025-26");
    expect(formatRateTime(periodStart("2026-04-15T00:00:00Z", "year"), "year")).toBe("FY 2026-27");
  });
});

describe("toChartPoints", () => {
  it("keeps every rate when not grouped", () => {
    expect(toChartPoints(points, "each")).toHaveLength(4);
  });

  it("averages each source separately within a month", () => {
    const grouped = toChartPoints(points, "month");
    expect(grouped.map((p) => [p.source, p.rate, p.count])).toEqual([
      ["VENDOR", 100, 1],
      ["VENDOR", 120, 2],
      ["OWN", 150, 1],
    ]);
  });
});

describe("summarizeRates", () => {
  it("reports lowest, average, latest and the change between first and last period", () => {
    const [own, vendor] = summarizeRates(points, "month");
    expect(vendor).toEqual({
      source: "VENDOR",
      count: 3,
      lowest: 100,
      average: 113.33,
      latest: 130,
      changePercent: 20,
    });
    // One period only: no trend to claim.
    expect(own!.changePercent).toBeNull();
  });
});
