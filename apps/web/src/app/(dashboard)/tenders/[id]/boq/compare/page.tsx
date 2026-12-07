"use client";

import {
  Card,
  CardContent,
  EMPTY_VALUE,
  formatMoney,
  KpiGrid,
  PageHeader,
  PageSkeleton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@bmp/ui";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

import { useCompareBoq } from "@/hooks/use-boq";
import { useTender, useTenders } from "@/hooks/use-tenders";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-store";

function formatDelta(value: number | null): string {
  if (value === null) return EMPTY_VALUE;
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatMoney(value)}`;
}

export default function BoqComparePage() {
  const params = useParams<{ id: string }>();
  const [compareTenderId, setCompareTenderId] = useState<string>("");

  const tenderQuery = useTender(params.id);
  useBreadcrumbLabel(params.id, tenderQuery.data?.title);
  const otherTendersQuery = useTenders({ page: 1, pageSize: 50 });
  const comparison = useCompareBoq(params.id, compareTenderId || undefined);

  if (tenderQuery.isLoading || !tenderQuery.data) {
    return <PageSkeleton />;
  }

  const candidateTenders = (otherTendersQuery.data?.items ?? []).filter((t) => t.id !== params.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={<>Compare BOQ — {tenderQuery.data.title}</>}
        back={
          <Link href={`/tenders/${params.id}`} className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="h-3 w-3" /> Back to tender
          </Link>
        }
      />

      <Card>
        <CardContent className="space-y-2 pt-6">
          <p className="text-sm font-medium">Compare against</p>
          <Select value={compareTenderId} onValueChange={setCompareTenderId}>
            <SelectTrigger className="max-w-md">
              <SelectValue placeholder="Select a tender" />
            </SelectTrigger>
            <SelectContent>
              {candidateTenders.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.tenderNumber} — {t.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {comparison.isLoading && compareTenderId && <Skeleton className="h-64 w-full" />}

      {comparison.data && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <KpiGrid>
              <StatCard label="This tender total" value={formatMoney(comparison.data.baseTotalAmount, { whole: true })} />
              <StatCard
                label="Comparison tender total"
                value={formatMoney(comparison.data.compareTotalAmount, { whole: true })}
              />
              <StatCard
                label="Difference"
                value={
                  <span
                    className={
                      comparison.data.compareTotalAmount < comparison.data.baseTotalAmount ? "text-destructive" : undefined
                    }
                  >
                    {formatDelta(comparison.data.compareTotalAmount - comparison.data.baseTotalAmount)}
                  </span>
                }
              />
            </KpiGrid>

            <div className="overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Description</TableHead>
                    <TableHead>Unit</TableHead>
                    <TableHead className="text-right">This rate</TableHead>
                    <TableHead className="text-right">Compare rate</TableHead>
                    <TableHead className="text-right">Rate Δ</TableHead>
                    <TableHead className="text-right">Amount Δ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {comparison.data.lines.map((line, index) => (
                    <TableRow key={`${line.description}-${index}`}>
                      <TableCell>{line.description}</TableCell>
                      <TableCell>{line.unit ?? EMPTY_VALUE}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(line.baseRate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(line.compareRate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatDelta(line.rateDelta)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatDelta(line.amountDelta)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
