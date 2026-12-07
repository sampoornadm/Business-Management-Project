"use client";

import * as React from "react";

import { cn } from "../lib/utils";

import { Card, CardContent, CardHeader, CardTitle } from "./card";
import { Skeleton } from "./skeleton";

export interface ChartCardProps {
  title: React.ReactNode;
  /** Small line under the title: the period, the unit, or what was left out ("Top 10 by spend"). */
  caption?: React.ReactNode;
  /** Header-right slot (a link, a small toggle). */
  action?: React.ReactNode;
  className?: string;
  loading?: boolean;
  empty?: boolean;
  emptyText?: React.ReactNode;
  /** Reserved height for the loading and empty states, so the card doesn't jump when data lands. */
  height?: number;
  children: React.ReactNode;
}

/** Card frame for one chart: title, caption, and its own loading and empty states. */
function ChartCard({
  title,
  caption,
  action,
  className,
  loading = false,
  empty = false,
  emptyText = "No data yet.",
  height = 260,
  children,
}: ChartCardProps) {
  return (
    // min-w-0: a ResponsiveContainer inside a grid track otherwise refuses to shrink with the window.
    <Card className={cn("min-w-0", className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 pb-2">
        <div className="min-w-0 space-y-1">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
          {caption && <p className="text-xs text-muted-foreground">{caption}</p>}
        </div>
        {action}
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="w-full" style={{ height }} />
        ) : empty ? (
          <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height }}>
            {emptyText}
          </p>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}

export { ChartCard };
