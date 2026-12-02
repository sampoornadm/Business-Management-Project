"use client";

import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@bmp/ui";
import { TrendingUp } from "lucide-react";

import { RateHistory } from "./rate-history";

/** "Rate history" link under a tender line; the chart is only fetched once opened. */
export function RateHistoryDialog({ boqItemId, description }: { boqItemId: string; description: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="link" size="sm" className="mt-1 h-auto p-0 text-xs">
          <TrendingUp className="mr-1 h-3 w-3" aria-hidden="true" />
          Rate history
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Rate history</DialogTitle>
          <DialogDescription className="line-clamp-3">{description}</DialogDescription>
        </DialogHeader>
        <RateHistory target={{ boqItemId }} />
      </DialogContent>
    </Dialog>
  );
}
