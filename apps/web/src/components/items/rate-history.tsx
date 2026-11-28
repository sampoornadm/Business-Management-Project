"use client";

import type { ItemRateSource } from "@bmp/types";
import {
  Button,
  formatDate,
  formatMoney,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@bmp/ui";
import { useState, type ReactNode } from "react";
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";

import { useItemRateHistory, type RateHistoryTarget } from "@/hooks/use-items";
import { CHART_COLORS } from "@/lib/chart-colors";
import { formatCompact } from "@/lib/finance-charts";
import {
  filterRatePoints,
  formatRateTime,
  RATE_SOURCE_LABELS,
  RATE_SOURCES,
  summarizeRates,
  toChartPoints,
  type RateChartPoint,
  type RateGrain,
} from "@/lib/item-rate-history";

const CHART_HEIGHT = 260;
const DAY_MS = 24 * 60 * 60 * 1000;
const axisTick = { fontSize: 12, fill: "hsl(var(--muted-foreground))", fontFamily: "var(--font-mono)" } as const;

// Shape as well as colour tells the three sources apart; our own rate carries the accent.
const SOURCE_STYLE: Record<ItemRateSource, { color: string; shape: "diamond" | "circle" | "triangle"; mark: string }> =
  {
    OWN: { color: CHART_COLORS.primary, shape: "diamond", mark: "◆" },
    VENDOR: { color: CHART_COLORS.muted, shape: "circle", mark: "●" },
    COMPETITOR: { color: "hsl(var(--foreground))", shape: "triangle", mark: "▲" },
  };

const GRAINS: Array<{ value: RateGrain; label: string }> = [
  { value: "each", label: "Each rate" },
  { value: "month", label: "Monthly" },
  { value: "year", label: "Yearly" },
];
const RANGES: Array<{ months: number | null; label: string }> = [
  { months: null, label: "All time" },
  { months: 12, label: "12 months" },
  { months: 36, label: "3 years" },
];
const ALL_PARTIES = "__all__";

function Toggle({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" size="sm" variant={pressed ? "secondary" : "ghost"} aria-pressed={pressed} onClick={onClick}>
      {children}
    </Button>
  );
}

function PointTooltip({
  active,
  payload,
  grain,
}: {
  active?: boolean;
  payload?: Array<{ payload: RateChartPoint }>;
  grain: RateGrain;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      <p className="font-medium">
        {RATE_SOURCE_LABELS[point.source]}
        {point.party ? ` · ${point.party}` : ""}
      </p>
      <p className="font-mono tabular-nums">{formatMoney(point.rate)}</p>
      <p className="text-muted-foreground">
        {grain === "each"
          ? formatDate(new Date(point.time).toISOString())
          : `${formatRateTime(point.time, grain)} · average of ${point.count}`}
      </p>
      {point.tenderNumber && <p className="text-muted-foreground">Tender {point.tenderNumber}</p>}
    </div>
  );
}

/** Rates over time for one item (or tender line), with grouping, range, source and party filters. */
export function RateHistory({ target }: { target: RateHistoryTarget }) {
  const historyQuery = useItemRateHistory(target);
  const [grain, setGrain] = useState<RateGrain>("each");
  const [months, setMonths] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<ItemRateSource>>(new Set());
  const [party, setParty] = useState<string | null>(null);

  if (historyQuery.isLoading) return <Skeleton className="w-full" style={{ height: CHART_HEIGHT }} />;
  if (!historyQuery.data) {
    return <p className="text-sm text-muted-foreground">Could not load the rate history. Try again.</p>;
  }

  const { points, unit } = historyQuery.data;
  if (points.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No rates recorded for this item yet. Vendor rates appear when an RFQ is finalized, yours when a tender is
        submitted, and yours and competitors&apos; after a comparative statement is fetched.
      </p>
    );
  }

  const present = RATE_SOURCES.filter((source) => points.some((p) => p.source === source));
  const parties = [...new Set(points.flatMap((p) => p.party ?? []))].sort();
  const units = new Set(points.flatMap((p) => (p.unit ? [p.unit.trim().toLowerCase()] : [])));
  const filtered = filterRatePoints(
    points,
    { sources: new Set(present.filter((s) => !hidden.has(s))), party, months },
    new Date(),
  );
  const chartPoints = toChartPoints(filtered, grain);
  const summaries = summarizeRates(filtered, grain);

  const times = chartPoints.map((p) => p.time);
  const first = Math.min(...times);
  const last = Math.max(...times);
  // A single date would otherwise collapse the axis to zero width.
  const pad = Math.max((last - first) * 0.05, 15 * DAY_MS);

  // A few dates label themselves; with many, five evenly spaced ones from first to last.
  const uniqueTimes = [...new Map(times.map((t) => [formatRateTime(t, grain), t])).values()];
  const ticks = uniqueTimes.length <= 6 ? uniqueTimes : [0, 1, 2, 3, 4].map((i) => first + ((last - first) * i) / 4);

  function toggleSource(source: ItemRateSource) {
    const next = new Set(hidden);
    if (!next.delete(source)) next.add(source);
    setHidden(next);
  }

  return (
    // min-w-0: inside a dialog (a grid) this would otherwise refuse to shrink and spill off a phone screen.
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Group by">
          {GRAINS.map((option) => (
            <Toggle key={option.value} pressed={grain === option.value} onClick={() => setGrain(option.value)}>
              {option.label}
            </Toggle>
          ))}
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Time range">
          {RANGES.map((option) => (
            <Toggle key={option.label} pressed={months === option.months} onClick={() => setMonths(option.months)}>
              {option.label}
            </Toggle>
          ))}
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Rate sources">
          {present.map((source) => (
            <Toggle key={source} pressed={!hidden.has(source)} onClick={() => toggleSource(source)}>
              <span className="mr-2" style={{ color: SOURCE_STYLE[source].color }} aria-hidden="true">
                {SOURCE_STYLE[source].mark}
              </span>
              {RATE_SOURCE_LABELS[source]}
            </Toggle>
          ))}
        </div>
        {parties.length > 1 && (
          <Select
            value={party ?? ALL_PARTIES}
            onValueChange={(value) => setParty(value === ALL_PARTIES ? null : value)}
          >
            <SelectTrigger className="h-9 w-56" aria-label="Vendor or competitor">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_PARTIES}>All vendors and competitors</SelectItem>
              {parties.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {units.size > 1 && (
        <p className="text-xs text-muted-foreground">
          These rates use different units ({[...units].join(", ")}), so compare them with care.
        </p>
      )}

      {chartPoints.length === 0 ? (
        <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height: CHART_HEIGHT }}>
          No rates match these filters
        </p>
      ) : (
        <>
          <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
            <ScatterChart margin={{ top: 8, right: 32, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_COLORS.border} />
              <XAxis
                type="number"
                dataKey="time"
                domain={[first - pad, last + pad]}
                // Label real dates (or periods), never the padded ends of the axis.
                ticks={ticks}
                tickFormatter={(time: number) => formatRateTime(time, grain)}
                tick={axisTick}
                tickLine={false}
              />
              <YAxis
                type="number"
                dataKey="rate"
                width={56}
                domain={["auto", "auto"]}
                tickFormatter={formatCompact}
                tick={axisTick}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip cursor={{ strokeDasharray: "3 3" }} content={<PointTooltip grain={grain} />} />
              {present.map((source) => (
                <Scatter
                  key={source}
                  name={RATE_SOURCE_LABELS[source]}
                  data={chartPoints.filter((p) => p.source === source)}
                  fill={SOURCE_STYLE[source].color}
                  shape={SOURCE_STYLE[source].shape}
                  // Straight segments only once grouped: between period averages, not between single quotes.
                  line={grain === "each" ? false : { stroke: SOURCE_STYLE[source].color }}
                  isAnimationActive={false}
                />
              ))}
            </ScatterChart>
          </ResponsiveContainer>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Source{unit ? ` (per ${unit})` : ""}</TableHead>
                <TableHead className="text-right">Rates</TableHead>
                <TableHead className="text-right">Lowest</TableHead>
                <TableHead className="text-right">Average</TableHead>
                <TableHead className="text-right">Latest</TableHead>
                <TableHead className="text-right">{grain === "year" ? "Change by year" : "Change by month"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summaries.map((row) => (
                <TableRow key={row.source}>
                  <TableCell>{RATE_SOURCE_LABELS[row.source]}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.count}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(row.lowest)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(row.average)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(row.latest)}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {row.changePercent === null ? "-" : `${row.changePercent > 0 ? "+" : ""}${row.changePercent}%`}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </div>
  );
}
