import type { ItemRatePointDto, ItemRateSource } from "@bmp/types";

export type RateGrain = "each" | "month" | "year";

export const RATE_SOURCES: ItemRateSource[] = ["OWN", "VENDOR", "COMPETITOR"];

export const RATE_SOURCE_LABELS: Record<ItemRateSource, string> = {
  OWN: "My rate",
  VENDOR: "Vendor quotes",
  COMPETITOR: "Competitors",
};

export interface RateFilters {
  sources: ReadonlySet<ItemRateSource>;
  /** A vendor or competitor name, or null for everyone. Our own rates have no party and always stay. */
  party: string | null;
  /** Only rates from the last N months, or null for all time. */
  months: number | null;
}

/** One dot on the chart: a single rate, or the average of one source's rates in a period. */
export interface RateChartPoint {
  source: ItemRateSource;
  /** Milliseconds: the rate's own date, or the period's start. */
  time: number;
  rate: number;
  count: number;
  /** Who quoted it (single rates only). */
  party: string | null;
  tenderNumber: string | null;
}

export interface RateSourceSummary {
  source: ItemRateSource;
  count: number;
  lowest: number;
  average: number;
  latest: number;
  /** % change of the average from the first period to the last; null when there is only one period. */
  changePercent: number | null;
}

export function filterRatePoints(points: ItemRatePointDto[], filters: RateFilters, now: Date): ItemRatePointDto[] {
  let since = -Infinity;
  if (filters.months !== null) {
    const from = new Date(now);
    from.setMonth(from.getMonth() - filters.months);
    since = from.getTime();
  }
  return points.filter(
    (point) =>
      filters.sources.has(point.source) &&
      (filters.party === null || point.source === "OWN" || point.party === filters.party) &&
      new Date(point.date).getTime() >= since,
  );
}

// Periods follow the Indian calendar the rest of the app uses: IST months, April–March years.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Start of the IST month or financial year containing `date`, as epoch milliseconds. */
export function periodStart(date: string, grain: "month" | "year"): number {
  const ist = new Date(new Date(date).getTime() + IST_OFFSET_MS);
  const month = ist.getUTCMonth();
  if (grain === "month") return Date.UTC(ist.getUTCFullYear(), month, 1) - IST_OFFSET_MS;
  const fyYear = month >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return Date.UTC(fyYear, 3, 1) - IST_OFFSET_MS;
}

export function formatRateTime(time: number, grain: RateGrain): string {
  const ist = new Date(time + IST_OFFSET_MS);
  if (grain === "year") {
    const year = ist.getUTCFullYear();
    return `FY ${year}-${String((year + 1) % 100).padStart(2, "0")}`;
  }
  return ist.toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: grain === "each" ? "numeric" : undefined,
    month: "short",
    year: "2-digit",
  });
}

const average = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;
const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Chart dots, oldest first. Grouped grains average each source within each period. */
export function toChartPoints(points: ItemRatePointDto[], grain: RateGrain): RateChartPoint[] {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  if (grain === "each") {
    return sorted.map((p) => ({
      source: p.source,
      time: new Date(p.date).getTime(),
      rate: p.rate,
      count: 1,
      party: p.party,
      tenderNumber: p.tenderNumber,
    }));
  }

  const buckets = new Map<string, { source: ItemRateSource; time: number; rates: number[] }>();
  for (const point of sorted) {
    const time = periodStart(point.date, grain);
    const key = `${point.source}:${time}`;
    const bucket = buckets.get(key) ?? { source: point.source, time, rates: [] };
    bucket.rates.push(point.rate);
    buckets.set(key, bucket);
  }
  return [...buckets.values()]
    .map((b) => ({
      source: b.source,
      time: b.time,
      rate: round2(average(b.rates)),
      count: b.rates.length,
      party: null,
      tenderNumber: null,
    }))
    .sort((a, b) => a.time - b.time);
}

/** One row per source that has rates. The trend compares monthly averages unless grouping by year. */
export function summarizeRates(points: ItemRatePointDto[], grain: RateGrain): RateSourceSummary[] {
  return RATE_SOURCES.flatMap((source) => {
    const own = points.filter((p) => p.source === source).sort((a, b) => a.date.localeCompare(b.date));
    if (own.length === 0) return [];
    const periods = toChartPoints(own, grain === "year" ? "year" : "month");
    const first = periods[0]!.rate;
    const last = periods[periods.length - 1]!.rate;
    return [
      {
        source,
        count: own.length,
        lowest: Math.min(...own.map((p) => p.rate)),
        average: round2(average(own.map((p) => p.rate))),
        latest: own[own.length - 1]!.rate,
        changePercent: periods.length > 1 && first > 0 ? Math.round(((last - first) / first) * 1000) / 10 : null,
      },
    ];
  });
}
