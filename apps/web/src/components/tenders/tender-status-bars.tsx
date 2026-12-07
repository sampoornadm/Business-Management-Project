"use client";

import { TENDER_STATUS_LABELS, type TenderStatus } from "@bmp/types";
import { Skeleton } from "@bmp/ui";
import Link from "next/link";

/**
 * Tender count per status as slim share bars, each row a link to the tender list filtered to that
 * status. The one "tenders by status" view — the dashboard and the pipeline report both use it.
 */
export function TenderStatusBars({
  counts,
  isLoading,
}: {
  counts: Partial<Record<TenderStatus, number>> | undefined;
  isLoading: boolean;
}) {
  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-full" />
      </div>
    );
  }

  // Pipeline order (Draft first), not the arbitrary order the counts arrive in.
  const rows = (Object.keys(TENDER_STATUS_LABELS) as TenderStatus[])
    .filter((status) => (counts?.[status] ?? 0) > 0)
    .map((status) => ({ status, label: TENDER_STATUS_LABELS[status], count: counts?.[status] ?? 0 }));
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No tenders yet.</p>;
  const peak = Math.max(...rows.map((row) => row.count));

  return (
    <ul className="space-y-1">
      {rows.map((row) => (
        <li key={row.status}>
          <Link
            href={`/tenders?status=${row.status}`}
            className="block rounded-md px-2 py-2 transition-colors hover:bg-accent"
          >
            <span className="flex items-baseline justify-between gap-2 text-sm">
              <span>{row.label}</span>
              <span className="font-mono tabular-nums text-muted-foreground">{row.count}</span>
            </span>
            <span className="mt-2 block h-1 rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-muted-foreground/40"
                style={{ width: `${(row.count / peak) * 100}%` }}
              />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
