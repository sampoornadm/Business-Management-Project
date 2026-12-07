"use client";

import { ChartCard, EMPTY_VALUE, formatMoney } from "@bmp/ui";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useCashBook, useExpenses, useFinanceSummary, useInvoices } from "@/hooks/use-finance";
import { CHART_AXIS_TICK, CHART_COLORS, CHART_CURSOR, CHART_HEIGHT, CHART_TOOLTIP } from "@/lib/chart-colors";
import { buildCashFlowMonths, formatMoneyTick, sumExpensesByCategory, sumInvoicesByStatus } from "@/lib/finance-charts";

const money = (value: number): string => formatMoney(value);
const truncateLabel = (value: string): string => (value.length > 16 ? `${value.slice(0, 15)}…` : value);

const sampleCaption = (label: string, shown: number, total: number): string | null =>
  total > shown ? `Based on the latest ${shown} of ${total} ${label}` : null;

/** Overview charts for the Finance page. Each card owns its own loading and empty state. */
export function FinanceCharts() {
  const summaryQuery = useFinanceSummary();
  const cashBookQuery = useCashBook();
  // Aggregates are computed client-side from the latest 100 rows (the API's page-size cap); the
  // card captions say so when there are more, rather than presenting a sample as the total.
  const invoicesQuery = useInvoices({ page: 1, pageSize: 100 });
  const expensesQuery = useExpenses({ page: 1, pageSize: 100 });

  const months = buildCashFlowMonths(cashBookQuery.data ?? [], new Date());
  const banks = summaryQuery.data?.bankBalances ?? [];
  const invoiceSlices = sumInvoicesByStatus(invoicesQuery.data?.items ?? []);
  const invoiceTotal = invoiceSlices.reduce((sum, s) => sum + s.amount, 0);
  const expenseBars = sumExpensesByCategory(expensesQuery.data?.items ?? []).slice(0, 6);

  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
      <ChartCard
        className="lg:col-span-2"
        title="Cash flow"
        caption="Money received vs paid out, last 6 months"
        loading={cashBookQuery.isLoading}
        empty={months.every((m) => m.received === 0 && m.paid === 0)}
        emptyText="No payments recorded in the last 6 months."
      >
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <ComposedChart data={months} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_COLORS.border} />
            <XAxis dataKey="label" tick={CHART_AXIS_TICK} />
            <YAxis tick={CHART_AXIS_TICK} width={56} tickFormatter={formatMoneyTick} />
            <Tooltip
              cursor={CHART_CURSOR}
              formatter={(value: number, name: string) => [money(value), name]}
              {...CHART_TOOLTIP}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="received" name="Received" fill={CHART_COLORS.primary} radius={[3, 3, 0, 0]} maxBarSize={28} />
            <Bar dataKey="paid" name="Paid out" fill={CHART_COLORS.muted} radius={[3, 3, 0, 0]} maxBarSize={28} />
            {/* foreground, not primary/signal: received bars already use primary, and some business
                themes are amber, so either would blur into the bars */}
            <Line
              dataKey="net"
              name="Net"
              type="monotone"
              stroke={CHART_COLORS.foreground}
              strokeWidth={2}
              strokeDasharray="4 3"
              dot={{ r: 3 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard
        title="Bank balances"
        caption="Current balance per account"
        loading={summaryQuery.isLoading}
        empty={banks.length === 0}
        emptyText="No bank accounts yet."
      >
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <BarChart data={banks} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={CHART_COLORS.border} />
            <XAxis type="number" tick={CHART_AXIS_TICK} tickFormatter={formatMoneyTick} />
            <YAxis type="category" dataKey="name" tick={CHART_AXIS_TICK} width={112} tickFormatter={truncateLabel} />
            <Tooltip
              cursor={CHART_CURSOR}
              formatter={(value: number) => [money(value), "Balance"]}
              {...CHART_TOOLTIP}
            />
            <Bar dataKey="balance" radius={[0, 3, 3, 0]} maxBarSize={28}>
              {banks.map((bank) => (
                <Cell
                  key={bank.bankAccountId}
                  fill={bank.balance < 0 ? CHART_COLORS.destructive : CHART_COLORS.primary}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard
        title="Invoices by status"
        caption={
          sampleCaption("invoices", invoicesQuery.data?.items.length ?? 0, invoicesQuery.data?.totalItems ?? 0) ??
          "Invoice value"
        }
        loading={invoicesQuery.isLoading}
        empty={invoiceSlices.length === 0}
        emptyText="No invoices yet."
      >
        <div className="flex flex-col gap-4" style={{ minHeight: CHART_HEIGHT }}>
          {/* One stacked bar for the share; the list below carries the labels and percentages. */}
          <div
            className="flex h-3 w-full gap-0.5 overflow-hidden rounded-sm"
            role="img"
            aria-label="Invoice value by status"
          >
            {invoiceSlices.map((slice) => (
              <div
                key={slice.status}
                className="h-full"
                style={{
                  backgroundColor: slice.color,
                  width: `${invoiceTotal > 0 ? (slice.amount / invoiceTotal) * 100 : 0}%`,
                }}
                title={`${slice.label}: ${money(slice.amount)}`}
              />
            ))}
          </div>
          <ul className="space-y-2 text-xs">
            {invoiceSlices.map((slice) => (
              <li key={slice.status} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: slice.color }} />
                <span className="min-w-0 flex-1 truncate">
                  {slice.label} <span className="text-muted-foreground">({slice.count})</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {invoiceTotal > 0 ? `${Math.round((slice.amount / invoiceTotal) * 100)}%` : EMPTY_VALUE}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </ChartCard>

      <ChartCard
        className="lg:col-span-2"
        title="Expenses by category"
        caption={
          sampleCaption("expenses", expensesQuery.data?.items.length ?? 0, expensesQuery.data?.totalItems ?? 0) ??
          "Paid vs still owed"
        }
        loading={expensesQuery.isLoading}
        empty={expenseBars.length === 0}
        emptyText="No expenses yet."
      >
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <BarChart data={expenseBars} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={CHART_COLORS.border} />
            <XAxis type="number" tick={CHART_AXIS_TICK} tickFormatter={formatMoneyTick} />
            <YAxis type="category" dataKey="label" tick={CHART_AXIS_TICK} width={80} />
            <Tooltip
              cursor={CHART_CURSOR}
              formatter={(value: number, name: string) => [money(value), name]}
              {...CHART_TOOLTIP}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="paid" name="Paid" stackId="expense" fill={CHART_COLORS.success} maxBarSize={28} />
            <Bar
              dataKey="outstanding"
              name="Still owed"
              stackId="expense"
              fill={CHART_COLORS.signal}
              radius={[0, 3, 3, 0]}
              maxBarSize={28}
            />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}
