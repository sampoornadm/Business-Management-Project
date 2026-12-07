"use client";

import type { TenderStatus } from "@bmp/types";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ChartCard,
  EMPTY_VALUE,
  formatMoney,
  Input,
  KpiGrid,
  PageHeader,
  Skeleton,
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@bmp/ui";
import { Clock, Download, Percent, Timer, Wallet } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { StatusBadge } from "@/components/status-badge";
import { TenderStatusBars } from "@/components/tenders/tender-status-bars";
import {
  downloadReportExport,
  useFinancialSummaryReport,
  useKpis,
  useProcurementSpendReport,
  useProjectCostingReport,
  useTenderPipelineReport,
  useVendorPerformanceReport,
} from "@/hooks/use-reports";
import { CHART_AXIS_TICK, CHART_COLORS, CHART_CURSOR, CHART_TOOLTIP } from "@/lib/chart-colors";
import { formatMoneyTick } from "@/lib/finance-charts";

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  return value.toLocaleString();
}

function formatDays(value: number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  return `${value.toFixed(1)} days`;
}

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  return `${value.toFixed(1)}%`;
}

function ExportButtons({
  reportKey,
  range,
}: {
  reportKey: "tender-pipeline" | "procurement-spend" | "project-costing" | "financial-summary" | "vendor-performance";
  range?: { from?: string; to?: string };
}) {
  return (
    <div className="flex gap-2">
      <Button variant="outline" size="sm" onClick={() => void downloadReportExport(reportKey, "xlsx", range)}>
        <Download className="mr-1.5 h-3.5 w-3.5" /> Excel
      </Button>
      <Button variant="outline" size="sm" onClick={() => void downloadReportExport(reportKey, "pdf", range)}>
        <Download className="mr-1.5 h-3.5 w-3.5" /> PDF
      </Button>
    </div>
  );
}

function DateRangeFilter({
  from,
  to,
  onFromChange,
  onToChange,
}: {
  from: string;
  to: string;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="report-from" className="text-sm text-muted-foreground">
        From
      </label>
      <Input id="report-from" type="date" value={from} onChange={(e) => onFromChange(e.target.value)} className="w-40" />
      <label htmlFor="report-to" className="text-sm text-muted-foreground">
        To
      </label>
      <Input id="report-to" type="date" value={to} onChange={(e) => onToChange(e.target.value)} className="w-40" />
    </div>
  );
}

function KpiCards() {
  const kpisQuery = useKpis();
  const kpis = kpisQuery.data;

  return (
    <KpiGrid className="xl:grid-cols-4">
      <StatCard
        label="Win rate"
        icon={Percent}
        isLoading={kpisQuery.isLoading}
        value={formatPercent(kpis?.winRate)}
        hint="All time, won of decided"
      />
      <StatCard
        label="Avg BOQ turnaround"
        icon={Clock}
        isLoading={kpisQuery.isLoading}
        value={formatDays(kpis?.avgBoqTurnaroundDays)}
      />
      <StatCard
        label="Avg goods receipt lead time"
        icon={Timer}
        isLoading={kpisQuery.isLoading}
        value={formatDays(kpis?.avgGoodsReceiptLeadDays)}
      />
      <StatCard
        label="Receivables DSO"
        icon={Wallet}
        isLoading={kpisQuery.isLoading}
        value={formatDays(kpis?.receivablesDsoDays)}
      />
    </KpiGrid>
  );
}

function TenderPipelineTab() {
  const reportQuery = useTenderPipelineReport();
  const report = reportQuery.data;
  const counts = Object.fromEntries(
    (report?.byStatus ?? []).map((row) => [row.status, row.count]),
  ) as Partial<Record<TenderStatus, number>>;

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ExportButtons reportKey="tender-pipeline" />
      </div>
      <KpiGrid>
        <StatCard label="Total tenders" isLoading={reportQuery.isLoading} value={formatNumber(report?.totalTenders)} />
        <StatCard
          label="Won / Lost"
          isLoading={reportQuery.isLoading}
          value={`${formatNumber(report?.wonCount)} / ${formatNumber(report?.lostCount)}`}
        />
        <StatCard
          label="Avg submission time"
          isLoading={reportQuery.isLoading}
          value={formatDays(report?.avgSubmissionDays)}
          hint="Created to deadline"
        />
      </KpiGrid>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Tenders by status</CardTitle>
        </CardHeader>
        <CardContent>
          <TenderStatusBars counts={counts} isLoading={reportQuery.isLoading} />
        </CardContent>
      </Card>
    </div>
  );
}

function ProcurementSpendTab() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const range = { from: from || undefined, to: to || undefined };
  const reportQuery = useProcurementSpendReport(range);
  const report = reportQuery.data;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
        <ExportButtons reportKey="procurement-spend" range={range} />
      </div>
      <KpiGrid>
        <StatCard
          label="Grand total spend"
          isLoading={reportQuery.isLoading}
          value={formatMoney(report?.grandTotal, { whole: true })}
          hint={from || to ? `${from || "start"} to ${to || "today"}` : "All time"}
        />
      </KpiGrid>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Spend by month</CardTitle>
        </CardHeader>
        <CardContent>
          {reportQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : (report?.byMonth.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">No purchase order spend in range.</p>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={report?.byMonth} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                <defs>
                  <linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_COLORS.primary} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={CHART_COLORS.primary} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_COLORS.border} />
                <XAxis dataKey="month" tick={CHART_AXIS_TICK} />
                <YAxis
                  tick={CHART_AXIS_TICK}
                  width={56}
                  tickFormatter={formatMoneyTick}
                />
                <Tooltip
                  cursor={{ stroke: CHART_COLORS.primary, strokeWidth: 1 }}
                  formatter={(value) => formatMoney(Number(value))}
                  {...CHART_TOOLTIP}
                />
                <Area
                  type="monotone"
                  dataKey="total"
                  stroke={CHART_COLORS.primary}
                  strokeWidth={2}
                  fill="url(#spendFill)"
                  activeDot={{ r: 5 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Spend by vendor</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead>
                <TableHead className="text-right">Total spend</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reportQuery.isLoading ? (
                <TableRow>
                  <TableCell colSpan={2}>
                    <Skeleton className="h-6 w-full" />
                  </TableCell>
                </TableRow>
              ) : (report?.byVendor.length ?? 0) === 0 ? (
                <TableRow>
                  <TableCell colSpan={2} className="text-center text-sm text-muted-foreground">
                    No purchase order spend in range.
                  </TableCell>
                </TableRow>
              ) : (
                report?.byVendor.map((row) => (
                  <TableRow key={row.vendorId}>
                    <TableCell>{row.vendorName}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.total)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function ProjectCostingTab() {
  const reportQuery = useProjectCostingReport();
  const report = reportQuery.data;
  const chartData = report?.projects ?? [];
  const totals = report?.totals;

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ExportButtons reportKey="project-costing" />
      </div>
      <KpiGrid className="xl:grid-cols-4">
        <StatCard
          label="Received from clients"
          isLoading={reportQuery.isLoading}
          value={formatMoney(totals?.received, { whole: true })}
        />
        <StatCard label="Total cost" isLoading={reportQuery.isLoading} value={formatMoney(totals?.totalCost, { whole: true })} />
        <StatCard
          label="Profit so far"
          isLoading={reportQuery.isLoading}
          value={
            <span className={(totals?.profit ?? 0) < 0 ? "text-destructive" : undefined}>
              {formatMoney(totals?.profit, { whole: true })}
            </span>
          }
        />
        <StatCard
          label="Expected profit"
          isLoading={reportQuery.isLoading}
          value={
            <span className={(totals?.expectedProfit ?? 0) < 0 ? "text-destructive" : undefined}>
              {formatMoney(totals?.expectedProfit, { whole: true })}
            </span>
          }
        />
      </KpiGrid>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Received vs. cost by project</CardTitle>
        </CardHeader>
        <CardContent>
          {reportQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : chartData.length === 0 ? (
            <p className="text-sm text-muted-foreground">No projects yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(120, chartData.length * 48)}>
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 16, bottom: 4 }}
                barGap={4}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={CHART_COLORS.border} />
                <XAxis
                  type="number"
                  tick={CHART_AXIS_TICK}
                  tickFormatter={formatMoneyTick}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  tick={CHART_AXIS_TICK}
                  width={160}
                />
                <Tooltip
                  cursor={CHART_CURSOR}
                  formatter={(value) => formatMoney(Number(value))}
                  {...CHART_TOOLTIP}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="received"
                  name="Received"
                  fill={CHART_COLORS.success}
                  radius={[0, 4, 4, 0]}
                  maxBarSize={16}
                />
                <Bar dataKey="totalCost" name="Cost" fill={CHART_COLORS.muted} radius={[0, 4, 4, 0]} maxBarSize={16} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Client PO value</TableHead>
                <TableHead className="text-right">Billed</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="text-right">Vendor POs</TableHead>
                <TableHead className="text-right">Freight</TableHead>
                <TableHead className="text-right">Other costs</TableHead>
                <TableHead className="text-right">Profit so far</TableHead>
                <TableHead className="text-right">Expected profit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reportQuery.isLoading ? (
                <TableRow>
                  <TableCell colSpan={10}>
                    <Skeleton className="h-6 w-full" />
                  </TableCell>
                </TableRow>
              ) : (report?.projects.length ?? 0) === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center text-sm text-muted-foreground">
                    No projects yet.
                  </TableCell>
                </TableRow>
              ) : (
                report?.projects.map((row) => (
                  <TableRow key={row.projectId}>
                    <TableCell>
                      <Link href={`/projects/${row.projectId}`} className="hover:underline">
                        {row.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.clientPoValue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.billed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.received)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.vendorCost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.freight)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.otherCosts)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${row.profit < 0 ? "text-destructive" : ""}`}>
                      {formatMoney(row.profit)}
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${row.expectedProfit < 0 ? "text-destructive" : ""}`}>
                      {formatMoney(row.expectedProfit)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function FinancialSummaryTab() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const range = { from: from || undefined, to: to || undefined };
  const reportQuery = useFinancialSummaryReport(range);
  const report = reportQuery.data;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
        <ExportButtons reportKey="financial-summary" range={range} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Received vs paid by month</CardTitle>
        </CardHeader>
        <CardContent>
          {reportQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : (report?.months.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">No payments in range.</p>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={report?.months} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_COLORS.border} />
                <XAxis dataKey="month" tick={CHART_AXIS_TICK} />
                <YAxis
                  tick={CHART_AXIS_TICK}
                  width={56}
                  tickFormatter={formatMoneyTick}
                />
                <Tooltip
                  cursor={CHART_CURSOR}
                  formatter={(value) => formatMoney(Number(value))}
                  {...CHART_TOOLTIP}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="received"
                  name="Received"
                  fill={CHART_COLORS.primary}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={32}
                  activeBar={{ fillOpacity: 0.75 }}
                />
                <Bar
                  dataKey="paid"
                  name="Paid"
                  fill={CHART_COLORS.muted}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={32}
                  activeBar={{ fillOpacity: 0.75 }}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function VendorPerformanceTab() {
  const reportQuery = useVendorPerformanceReport();
  const report = reportQuery.data;
  const rated = (report?.vendors ?? []).filter((v) => v.onTimeDeliveryRate !== null);
  const chartData = rated.slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ExportButtons reportKey="vendor-performance" />
      </div>
      <ChartCard
        title="On-time delivery by vendor"
        caption={rated.length > chartData.length ? `First ${chartData.length} of ${rated.length} rated vendors` : undefined}
        loading={reportQuery.isLoading}
        empty={chartData.length === 0}
        emptyText="No vendor deliveries recorded yet."
      >
        <ResponsiveContainer width="100%" height={Math.max(120, chartData.length * 40)}>
          <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 24, left: 16, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={CHART_COLORS.border} />
            <XAxis
              type="number"
              domain={[0, 100]}
              tick={CHART_AXIS_TICK}
              tickFormatter={(value: number) => `${value}%`}
            />
            <YAxis type="category" dataKey="vendorName" tick={CHART_AXIS_TICK} width={160} />
            <Tooltip cursor={CHART_CURSOR} formatter={(value) => `${Number(value).toFixed(1)}%`} {...CHART_TOOLTIP} />
            <Bar dataKey="onTimeDeliveryRate" name="On-time delivery" radius={[0, 4, 4, 0]} maxBarSize={20}>
              {chartData.map((row) => (
                <Cell
                  key={row.vendorId}
                  fill={
                    (row.onTimeDeliveryRate ?? 0) >= 90
                      ? CHART_COLORS.success
                      : (row.onTimeDeliveryRate ?? 0) < 70
                        ? CHART_COLORS.destructive
                        : CHART_COLORS.primary
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead>
                <TableHead className="text-right">Avg rating</TableHead>
                <TableHead className="text-right">Total ratings</TableHead>
                <TableHead className="text-right">On-time delivery</TableHead>
                <TableHead className="text-right">Total POs</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reportQuery.isLoading ? (
                <TableRow>
                  <TableCell colSpan={5}>
                    <Skeleton className="h-6 w-full" />
                  </TableCell>
                </TableRow>
              ) : (report?.vendors.length ?? 0) === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                    No vendors with purchase order activity.
                  </TableCell>
                </TableRow>
              ) : (
                report?.vendors.map((row) => (
                  <TableRow key={row.vendorId}>
                    <TableCell>{row.vendorName}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.averageRating?.toFixed(1) ?? EMPTY_VALUE}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.totalRatings}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatPercent(row.onTimeDeliveryRate)}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.totalPurchaseOrders}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Cross-module insights across tenders, procurement, projects, and finance."
      />

      <KpiCards />

      <Tabs defaultValue="tender-pipeline">
        <TabsList>
          <TabsTrigger value="tender-pipeline">Tender pipeline</TabsTrigger>
          <TabsTrigger value="procurement-spend">Procurement spend</TabsTrigger>
          <TabsTrigger value="project-costing">Project profit</TabsTrigger>
          <TabsTrigger value="financial-summary">Financial summary</TabsTrigger>
          <TabsTrigger value="vendor-performance">Vendor performance</TabsTrigger>
        </TabsList>
        <TabsContent value="tender-pipeline">
          <TenderPipelineTab />
        </TabsContent>
        <TabsContent value="procurement-spend">
          <ProcurementSpendTab />
        </TabsContent>
        <TabsContent value="project-costing">
          <ProjectCostingTab />
        </TabsContent>
        <TabsContent value="financial-summary">
          <FinancialSummaryTab />
        </TabsContent>
        <TabsContent value="vendor-performance">
          <VendorPerformanceTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
