import type { FilterCondition } from "./filtering.js";

// A resolved item's current classification. categoryId set + confirmed:false is an AI guess
// awaiting review; confirmed:true is human-approved; categoryId null is unclassified.
export interface ItemClassificationDto {
  categoryId: string | null;
  categoryPath: string | null; // "Electrical > Cable"
  confirmed: boolean;
  aiConfidence: number | null;
  // True when the LLM classify path reported high confidence but the nearest known item was a
  // weak semantic match — flags this suggestion as worth a closer look, distinct from an
  // ordinary unconfirmed AI guess with decent grounding.
  needsReview: boolean;
}

export interface ItemListEntryDto extends ItemClassificationDto {
  id: string;
  canonicalName: string;
  /** Generated 11-digit internal code (CC SS FFFF VVV); null only before backfill. */
  itemCode: string | null;
  unit: string | null;
  quoteCount: number;
  vendorCount: number;
  minRate: number | null;
  maxRate: number | null;
  avgRate: number | null;
  lastQuotedAt: string | null;
}

export interface ItemDetailDto extends ItemClassificationDto {
  id: string;
  canonicalName: string;
  /** Generated 11-digit internal code (CC SS FFFF VVV); null only before backfill. */
  itemCode: string | null;
  unit: string | null;
  /** Vendor rates recorded by RFQ "Finalize rates", newest first. */
  vendorRates: ItemVendorRateDto[];
  /** The owner's own quoted rates, one per submitted tender, newest first. */
  ownRates: ItemOwnRateDto[];
}

export interface ItemVendorRateDto {
  id: string;
  rate: number;
  effectiveDate: string;
  vendorId: string | null;
  vendorName: string | null;
  rfqId: string | null;
  make: string | null;
  model: string | null;
  /** True for the quote that was selected as the purchase rate on its RFQ. */
  isDefault: boolean;
}

export interface ItemOwnRateDto {
  id: string;
  rate: number;
  baseRate: number | null;
  markupPercent: number | null;
  effectiveDate: string;
  tenderId: string | null;
  tenderNumber: string | null;
}

export const ITEM_SORT_FIELDS = [
  "canonicalName",
  "categoryPath",
  "unit",
  "quoteCount",
  "minRate",
  "maxRate",
  "avgRate",
  "lastQuotedAt",
] as const;
export type ItemSortField = (typeof ITEM_SORT_FIELDS)[number];

// Only columns with a real, directly-filterable Prisma field on Item. quoteCount/minRate/
// maxRate/avgRate/lastQuotedAt are aggregates computed in-memory from RfqQuote rows (see
// items.service.ts#listItems) and aren't pushed down as filter chips — they stay sortable only.
export const ITEM_FILTER_FIELDS = ["canonicalName", "unit", "categoryPath"] as const;
export type ItemFilterField = (typeof ITEM_FILTER_FIELDS)[number];

export interface ListItemsQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  // "classified" | "unclassified" | "unconfirmed" | "needs_review" — filter by classification state.
  status?: "classified" | "unclassified" | "unconfirmed" | "needs_review";
  filters?: FilterCondition[];
  sortBy?: ItemSortField;
  sortDir?: "asc" | "desc";
}

// Confirm or override an item's category. categoryId null clears it; confirmed defaults true
// (a human touched it).
export interface UpdateItemCategoryInput {
  categoryId: string | null;
  confirmed?: boolean;
}

// Rename the item's canonical name — the one place that controls the concise/refined name
// used everywhere downstream (RFQ vendor-facing text, rate matching, price history grouping).
export interface RenameItemInput {
  canonicalName: string;
}

/** Display form of the generated 11-digit item code: `73 18 0042 001` (CC SS FFFF VVV). */
export function formatItemCodeForDisplay(code: string): string {
  return /^\d{11}$/.test(code) ? `${code.slice(0, 2)} ${code.slice(2, 4)} ${code.slice(4, 8)} ${code.slice(8)}` : code;
}

export type ItemRateSource = "VENDOR" | "OWN" | "COMPETITOR";

/** One rate seen for an item: a vendor's quote, our quoted rate, or a competitor's at price opening. */
export interface ItemRatePointDto {
  source: ItemRateSource;
  rate: number;
  date: string;
  unit: string | null;
  /** Vendor or competitor name; null for our own rate. */
  party: string | null;
  tenderId: string | null;
  tenderNumber: string | null;
}

export interface ItemRateHistoryDto {
  /** Null when a tender line has no inventory item yet (competitor rates can still match it). */
  itemId: string | null;
  name: string;
  unit: string | null;
  /** Oldest first. */
  points: ItemRatePointDto[];
}
