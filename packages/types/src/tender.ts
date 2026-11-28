import type { FilterCondition } from "./filtering.js";

// PRICE_OPENED: the client has opened the price bids and published every bidder's rates, but
// has not said who gets the order. Our standing (L1, L2, ...) is known; the result is not.
export const TENDER_STATUSES = ["DRAFT", "SUBMITTED", "PRICE_OPENED", "WON", "LOST", "CANCELLED"] as const;

export type TenderStatus = (typeof TENDER_STATUSES)[number];

export const TENDER_STATUS_LABELS: Record<TenderStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  PRICE_OPENED: "Price opened",
  WON: "Won",
  LOST: "Lost",
  CANCELLED: "Cancelled",
};

/**
 * Legal status transitions. Enforced server-side (source of truth) and used
 * client-side only to disable illegal options in the status-change UI.
 */
export const TENDER_STATUS_TRANSITIONS: Record<TenderStatus, TenderStatus[]> = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  // A result can still be recorded straight from Submitted: not every client publishes a price opening.
  SUBMITTED: ["PRICE_OPENED", "WON", "LOST", "CANCELLED", "DRAFT"],
  PRICE_OPENED: ["WON", "LOST", "CANCELLED", "SUBMITTED"],
  WON: ["PRICE_OPENED", "SUBMITTED"],
  LOST: ["PRICE_OPENED", "SUBMITTED"],
  CANCELLED: ["DRAFT", "SUBMITTED"],
};

export const TENDER_TERMINAL_STATUSES: TenderStatus[] = ["WON", "LOST", "CANCELLED"];

const TENDER_STATUS_STAGE: Record<TenderStatus, number> = {
  DRAFT: 0,
  SUBMITTED: 1,
  PRICE_OPENED: 2,
  WON: 3,
  LOST: 3,
  CANCELLED: 3,
};

/** A move to an earlier stage (un-submitting, reopening a result) — needs tenders:revert_status. */
export function isTenderStatusReversal(from: TenderStatus, to: TenderStatus): boolean {
  return TENDER_STATUS_STAGE[to] < TENDER_STATUS_STAGE[from];
}

export const TENDER_KINDS = ["TENDER", "BUDGETARY"] as const;
export type TenderKind = (typeof TENDER_KINDS)[number];

export const TENDER_KIND_LABELS: Record<TenderKind, string> = {
  TENDER: "Tender",
  BUDGETARY: "Budgetary Quotation",
};

/** How the client picks winners: the whole bid (L1 overall gets the order) or item by item. */
export const TENDER_EVALUATION_CRITERIA = ["OVERALL", "INDIVIDUAL"] as const;
export type TenderEvaluationCriteria = (typeof TENDER_EVALUATION_CRITERIA)[number];
export const TENDER_EVALUATION_CRITERIA_LABELS: Record<TenderEvaluationCriteria, string> = {
  OVERALL: "Overall",
  INDIVIDUAL: "Individual",
};

/**
 * Maps the document's own wording onto the two criteria, or undefined when it is neither (the
 * caller may then ask the AI). "Individual" is tested first: "item-wise, not overall" must not
 * read as Overall.
 */
export function matchEvaluationCriteria(text: string | null | undefined): TenderEvaluationCriteria | undefined {
  const value = text?.trim().toLowerCase();
  if (!value) return undefined;
  if (/individual|item[\s-]*wise|per[\s-]*item|each item|line[\s-]*item|separately/.test(value)) return "INDIVIDUAL";
  if (/overall|all items|whole|total|lump|package|composite|combined|single order/.test(value)) {
    return "OVERALL";
  }
  return undefined;
}

export const TENDER_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type TenderPriority = (typeof TENDER_PRIORITIES)[number];

export const TENDER_FILTER_FIELDS = [
  "tenderNumber",
  "title",
  "clientName",
  "status",
  "priority",
  "evaluationCriteria",
  "department",
  "submissionDate",
] as const;
export type TenderFilterField = (typeof TENDER_FILTER_FIELDS)[number];

export const TENDER_SORT_FIELDS = [
  "tenderNumber",
  "title",
  "clientName",
  "status",
  "priority",
  "evaluationCriteria",
  "submissionDate",
  "createdAt",
  "assigneeCount",
] as const;
export type TenderSortField = (typeof TENDER_SORT_FIELDS)[number];

export const TENDER_ASSIGNEE_ROLES = ["OWNER", "ESTIMATOR", "REVIEWER", "OTHER"] as const;
export type TenderAssigneeRole = (typeof TENDER_ASSIGNEE_ROLES)[number];

/** Curated suggestions only — the field is free text, not a DB enum. */
export const TENDER_TYPES = ["OPEN", "LIMITED", "SINGLE", "EOI", "RFP", "RFQ"] as const;

/** Curated suggestions only — the field is free text, not a DB enum. */
export const TENDER_CATEGORIES = [
  "CIVIL",
  "ELECTRICAL",
  "MECHANICAL",
  "INFRASTRUCTURE",
  "ROAD",
  "BUILDING",
  "WATER_SUPPLY",
  "OTHER",
] as const;

export const TENDER_DOCUMENT_TYPES = [
  "NIT",
  "BOQ",
  "TECHNICAL_SPECS",
  "DRAWINGS",
  "CORRIGENDUM",
  "TENDER_NOTICE",
  "ADDENDUM",
  "BILL",
  "UNDERTAKING",
  "QUOTATION",
  "GENERAL",
] as const;
export type TenderDocumentType = (typeof TENDER_DOCUMENT_TYPES)[number];

export interface TenderDocumentChecklistDto {
  required: Array<{ type: TenderDocumentType; matchedPhrase: string }>;
  uploaded: TenderDocumentType[];
  missing: TenderDocumentType[];
}

/**
 * Short, filesystem-friendly subfolder names for the local-docs-sync feature
 * (apps/server/src/modules/tenders/local-docs/). Used both to create the
 * subfolder tree and, reversed case-insensitively, to map a subfolder name
 * back to a documentType when a file is dropped in.
 */
export const TENDER_DOCUMENT_TYPE_FOLDER_NAMES: Record<TenderDocumentType, string> = {
  NIT: "NIT",
  BOQ: "BOQ",
  TECHNICAL_SPECS: "Technical Specs",
  DRAWINGS: "Drawings",
  CORRIGENDUM: "Corrigendum",
  TENDER_NOTICE: "Tender Notice",
  ADDENDUM: "Addendum",
  BILL: "Bills",
  UNDERTAKING: "Undertakings",
  QUOTATION: "Quotations",
  GENERAL: "General",
};

export interface TenderOrganizationSummaryDto {
  id: string;
  name: string;
  type: "GOVERNMENT" | "PRIVATE";
}

export interface TenderAssigneeDto {
  id: string;
  role: TenderAssigneeRole;
  user: { id: string; firstName: string; lastName: string; email: string };
  assignedBy: { id: string; firstName: string; lastName: string };
  createdAt: string;
}

export interface TenderCompetitorDto {
  id: string;
  competitorName: string;
  bidAmount: number | null;
  isWinningBid: boolean;
  remarks: string | null;
  createdAt: string;
}

export interface TenderTagDto {
  id: string;
  name: string;
  color: string | null;
}

export interface TenderPinnedNoteDto {
  id: string;
  lineText: string;
}

// Everything except tenderNumber/title is nullable: a tender is often created from a source
// document that doesn't state a field (an RFx routinely has no submission deadline), and a
// blank the user can fill in beats a fabricated "Not specified". See the Tender model.
export interface TenderListItemDto {
  id: string;
  tenderNumber: string;
  title: string;
  department: string | null;
  client: TenderOrganizationSummaryDto;
  type: string | null;
  category: string | null;
  status: TenderStatus;
  priority: TenderPriority;
  kind: TenderKind;
  estimatedCost: number | null;
  submissionDate: string | null;
  assigneeCount: number;
  evaluationCriteria: TenderEvaluationCriteria | null;
  /** Items won on an Individual-evaluation tender won on only some of them; 0 for a whole-tender win. */
  wonItemCount: number;
  /** Priceable BOQ lines when it was won on some of them; null when unknown (whole win, or older result). */
  wonItemsTotal: number | null;
  wonItemNames: string[];
  createdAt: string;
}

export interface TenderLinkedBudgetaryDto {
  id: string;
  tenderNumber: string;
  title: string;
  updatedAt: string;
}

/** A BOQ line we won, as it stood when the result was recorded (the BOQ may change later). */
export interface TenderWonItemDto {
  boqItemId: string;
  itemCode: string | null;
  description: string;
  unit: string | null;
  quantity: number | null;
  rate: number | null;
  amount: number | null;
}

export interface TenderDto extends TenderListItemDto {
  location: string | null;
  state: string | null;
  emdAmount: number | null;
  tenderFee: number | null;
  documentFee: number | null;
  openingDate: string | null;
  validityPeriodDays: number | null;
  /** Days after PO receipt that we promise delivery in (default 120). */
  deliveryPeriodDays: number;
  /** Delivery period the tender's notes ask for, in days; null when they state none. Derived on read. */
  tenderDeliveryDays: number | null;
  /** True when the notes ask for a shorter delivery than `deliveryPeriodDays` — user should check. */
  deliveryPeriodNeedsReview: boolean;
  statusChangedAt: string;
  description: string | null;
  remarks: string | null;
  notes: string | null;
  dealingOfficerName: string | null;
  dealingOfficerEmail: string | null;
  dealingOfficerPhone: string | null;
  /** The items we won, for an Individual-evaluation tender won on only some of them; empty otherwise. */
  wonItems: TenderWonItemDto[];
  winnerName: string | null;
  winningBidAmount: number | null;
  lossReason: string | null;
  /** Set while the current BOQ's rates are finalized (locked); required before SUBMITTED. */
  ratesLockedAt: string | null;
  ratesLockedByName: string | null;
  /** Reference number of the latest submission; prefilled on resubmission. */
  submissionReference: string | null;
  /** SAIL ISP response number from the last portal fill; suggested as the submission reference. */
  portalResponseNumber: string | null;
  convertedFrom: TenderLinkedBudgetaryDto | null;
  createdBy: { id: string; firstName: string; lastName: string };
  assignees: TenderAssigneeDto[];
  competitors: TenderCompetitorDto[];
  pinnedNotes: TenderPinnedNoteDto[];
  tags: TenderTagDto[];
  updatedAt: string;
}

export interface CreateTenderInput {
  tenderNumber: string;
  title: string;
  clientId: string;
  department?: string;
  type?: string;
  category?: string;
  location?: string;
  state?: string;
  estimatedCost?: number;
  emdAmount?: number;
  tenderFee?: number;
  documentFee?: number;
  submissionDate?: string;
  openingDate?: string;
  validityPeriodDays?: number;
  deliveryPeriodDays?: number;
  priority?: TenderPriority;
  kind?: TenderKind;
  description?: string;
  remarks?: string;
  notes?: string;
  dealingOfficerName?: string;
  dealingOfficerEmail?: string;
  dealingOfficerPhone?: string;
  evaluationCriteria?: TenderEvaluationCriteria;
}

export type UpdateTenderInput = Partial<CreateTenderInput> & { convertedFromId?: string | null };

export interface TenderExtractionFields {
  tenderNumber?: string;
  title?: string;
  department?: string;
  type?: string;
  category?: string;
  location?: string;
  state?: string;
  estimatedCost?: number;
  emdAmount?: number;
  tenderFee?: number;
  documentFee?: number;
  submissionDate?: string;
  openingDate?: string;
  validityPeriodDays?: number;
  deliveryPeriodDays?: number;
  description?: string;
  remarks?: string;
  notes?: string;
  dealingOfficerName?: string;
  dealingOfficerEmail?: string;
  dealingOfficerPhone?: string;
  evaluationCriteria?: TenderEvaluationCriteria;
}

export interface ExtractedTenderItem {
  /** Absent for the formats that carry no material code (Word "TnC" item tables, most quotation forms). */
  itemCode?: string;
  description: string;
  quantity?: number;
  unit?: string;
}

export interface TenderExtractionResultDto {
  fields: TenderExtractionFields;
  items: ExtractedTenderItem[];
  suggestedClientId?: string;
  suggestedClientName?: string;
  warnings: string[];
  /**
   * Present when AI Terms & Notes cleanup is running in the background. `fields.notes` already
   * holds the raw extracted text and is usable as-is; poll
   * `GET /tenders/extract/notes/{notesJobId}` until `status` is `"ready"` to swap in the cleaned
   * version. Absent when AI notes cleanup is off or the document has no notes.
   */
  notesJobId?: string;
}

export interface TenderNotesJobDto {
  status: "pending" | "ready";
  /** LLM calls finished out of `totalSteps` (one per recognised section; 1 when the whole document is one call). */
  completedSteps: number;
  totalSteps: number;
  /** Cleaned notes markdown. Undefined while pending, and when cleanup produced nothing usable. */
  notes?: string;
  warnings: string[];
}

export interface ChangeTenderStatusInput {
  status: TenderStatus;
  remarks?: string;
  winnerName?: string;
  winningBidAmount?: number;
  lossReason?: string;
  /** On Won: the BOQ lines the order came for, when it is not the whole tender (Individual evaluation). */
  wonItemIds?: string[];
  /** Required on DRAFT/CANCELLED → SUBMITTED for TENDER kind; kept from the last submission otherwise. */
  submissionReference?: string;
}

export interface AddTenderAssigneeInput {
  userId: string;
  role?: TenderAssigneeRole;
}

export interface CreateTenderCompetitorInput {
  competitorName: string;
  bidAmount?: number;
  isWinningBid?: boolean;
  remarks?: string;
}

export type UpdateTenderCompetitorInput = Partial<CreateTenderCompetitorInput>;

export interface PinTenderNoteInput {
  lineText: string;
}

export interface ListTendersQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: TenderStatus;
  kind?: TenderKind;
  clientId?: string;
  department?: string;
  priority?: TenderPriority;
  assigneeUserId?: string;
  submissionDateFrom?: string;
  submissionDateTo?: string;
  filters?: FilterCondition[];
  sortBy?: TenderSortField;
  sortDir?: "asc" | "desc";
}

export interface TenderStatusHistoryEntryDto {
  id: string;
  fromStatus: TenderStatus | null;
  toStatus: TenderStatus;
  remarks: string | null;
  changedBy: { id: string; firstName: string; lastName: string } | null;
  changedAt: string;
  /** Set when this status change was a fresh submission (DRAFT → SUBMITTED, …). */
  submission: { number: number; reference: string | null; summary: string } | null;
}

/** One leaf BOQ line as frozen in a tender submission. */
export interface TenderSubmissionLineDto {
  boqItemId: string;
  description: string;
  unit: string | null;
  quantity: number | null;
  rate: number | null;
  amount: number | null;
  baseRate: number | null;
  markupPercent: number | null;
  vendorId: string | null;
  vendorName: string | null;
  hsnCode: string | null;
  technicalDeviation: string | null;
}

export type SubmissionLineField =
  | "rate"
  | "baseRate"
  | "markupPercent"
  | "vendor"
  | "quantity"
  | "hsnCode"
  | "technicalDeviation";

/** A line present in both submissions, with the fields that differ. */
export interface SubmissionLineDiff {
  before: TenderSubmissionLineDto;
  after: TenderSubmissionLineDto;
  changed: SubmissionLineField[];
}

/** What changed between a submission and the one immediately before it. */
export interface SubmissionChanges {
  reference: { before: string | null; after: string | null } | null;
  total: { before: number; after: number } | null;
  lines: SubmissionLineDiff[];
  added: TenderSubmissionLineDto[];
  removed: TenderSubmissionLineDto[];
}

/** Won and lost tenders for one calendar month ("2026-11"), by the date the outcome was recorded. */
export interface TenderOutcomeMonthDto {
  month: string;
  won: number;
  lost: number;
}

export interface TenderDashboardStatsDto {
  totalActive: number;
  byStatus: Partial<Record<TenderStatus, number>>;
  upcomingDeadlines: TenderListItemDto[];
  /** Submitted and price-opened tenders still waiting for a result. */
  bidsInPlay: {
    count: number;
    /** Sum of each tender's latest recorded submission total. */
    value: number;
    /** Tenders in play with no recorded submission (submitted before snapshots existed); not in `value`. */
    unrecordedCount: number;
  };
  /** The last 12 months, oldest first, current month last. */
  outcomesByMonth: TenderOutcomeMonthDto[];
}
