import { randomUUID } from "node:crypto";

import type {
  Prisma,
  PrismaClient,
  TenderAssigneeRole,
  TenderKind,
  TenderPriority,
  TenderStatus,
} from "@bmp/database";
import type { FilterCondition, TenderSortField, TenderWonItemDto } from "@bmp/types";

import type { PaginationParams } from "../../core/interfaces/pagination.js";
import { buildPrismaFilterWhere } from "../../shared/utils/filtering.js";
import { toSkipTake } from "../../shared/utils/pagination.js";

import { TENDER_FILTER_COLUMNS, TENDER_SORT_COLUMNS } from "./tenders.filter-columns.js";

/**
 * Free-text tender match used by the tenders list and global search: title, tender number, or any
 * submission number we used for it (current reference, an earlier submission's, or the portal's
 * response number).
 */
export function tenderTextSearchWhere(query: string): Prisma.TenderWhereInput {
  const contains = { contains: query, mode: "insensitive" } as const;
  return {
    OR: [
      { title: contains },
      { tenderNumber: contains },
      { submissionReference: contains },
      { submissions: { some: { submissionReference: contains } } },
      { portalBids: { some: { responseNumber: contains } } },
    ],
  };
}

const userSummarySelect = { id: true, firstName: true, lastName: true, email: true } as const;
const actorSummarySelect = { id: true, firstName: true, lastName: true } as const;

const tenderListArgs = {
  include: {
    client: { select: { id: true, name: true, type: true } },
    _count: { select: { assignees: true } },
  },
} satisfies Prisma.TenderDefaultArgs;

export type TenderListItem = Prisma.TenderGetPayload<typeof tenderListArgs>;

const tenderDetailArgs = {
  include: {
    client: { select: { id: true, name: true, type: true } },
    createdBy: { select: actorSummarySelect },
    assignees: {
      include: { user: { select: userSummarySelect }, assignedBy: { select: actorSummarySelect } },
      orderBy: { createdAt: "asc" },
    },
    competitors: { orderBy: { createdAt: "asc" } },
    pinnedNotes: { orderBy: { createdAt: "asc" } },
    tags: { include: { tag: true } },
    convertedFrom: { select: { id: true, tenderNumber: true, title: true, updatedAt: true } },
    ratesLockedBy: { select: actorSummarySelect },
    portalBids: { where: { portalCode: "SAIL_ISP" }, select: { responseNumber: true } },
  },
} satisfies Prisma.TenderDefaultArgs;

export type TenderDetail = Prisma.TenderGetPayload<typeof tenderDetailArgs>;
export type TenderAssigneeWithRelations = TenderDetail["assignees"][number];

const tenderDocGenArgs = {
  include: {
    business: { select: { code: true, name: true, address: true, gstNumber: true, panNumber: true } },
    client: { select: { name: true, address: true } },
    pinnedNotes: { orderBy: { createdAt: "asc" } },
  },
} satisfies Prisma.TenderDefaultArgs;

export type TenderForDocumentGeneration = Prisma.TenderGetPayload<typeof tenderDocGenArgs>;

export interface CreateTenderData {
  tenderNumber?: string;
  title: string;
  department?: string | null;
  clientId: string;
  type?: string | null;
  category?: string | null;
  location?: string | null;
  state?: string | null;
  estimatedCost?: number | null;
  emdAmount?: number | null;
  tenderFee?: number | null;
  documentFee?: number | null;
  submissionDate?: Date | null;
  openingDate?: Date | null;
  validityPeriodDays?: number | null;
  deliveryPeriodDays?: number;
  priority?: TenderPriority;
  kind?: TenderKind;
  convertedFromId?: string | null;
  description?: string | null;
  remarks?: string | null;
  notes?: string | null;
  dealingOfficerName?: string | null;
  dealingOfficerEmail?: string | null;
  dealingOfficerPhone?: string | null;
  evaluationCriteria?: string | null;
  businessId: string;
  createdById: string;
}

export type UpdateTenderData = Partial<Omit<CreateTenderData, "createdById" | "kind">>;

export interface TenderFilters {
  businessId: string;
  search?: string;
  status?: TenderStatus;
  kind?: TenderKind;
  clientId?: string;
  department?: string;
  priority?: TenderPriority;
  assigneeUserId?: string;
  submissionDateFrom?: Date;
  submissionDateTo?: Date;
  filters?: FilterCondition[];
  sortBy?: TenderSortField;
  sortDir?: "asc" | "desc";
}

export interface StatusChangeData {
  status: TenderStatus;
  statusChangedAt: Date;
  winnerName?: string | null;
  winningBidAmount?: number | null;
  lossReason?: string | null;
  wonItems?: TenderWonItemDto[];
  wonItemsTotal?: number | null;
  submissionReference?: string;
}

export interface RatesLockData {
  ratesLockedAt: Date | null;
  ratesLockedById: string | null;
}

export interface CreateCompetitorData {
  competitorName: string;
  bidAmount?: number | null;
  isWinningBid?: boolean;
  remarks?: string | null;
}

export type UpdateCompetitorData = Partial<CreateCompetitorData>;

export interface ITendersRepository {
  findById(id: string, businessId: string): Promise<TenderDetail | null>;
  findByTenderNumber(tenderNumber: string, businessId: string): Promise<{ id: string } | null>;
  findForDocumentGeneration(id: string, businessId: string): Promise<TenderForDocumentGeneration | null>;
  findMany(
    pagination: PaginationParams,
    filters: TenderFilters,
  ): Promise<{ items: TenderListItem[]; totalItems: number }>;
  create(data: CreateTenderData): Promise<TenderDetail>;
  update(id: string, data: UpdateTenderData): Promise<TenderDetail>;
  updateStatus(id: string, data: StatusChangeData): Promise<TenderDetail>;
  setRatesLock(id: string, data: RatesLockData): Promise<TenderDetail>;
  delete(id: string): Promise<void>;

  findAssignee(tenderId: string, userId: string): Promise<{ id: string } | null>;
  addAssignee(
    tenderId: string,
    userId: string,
    role: TenderAssigneeRole,
    assignedById: string,
  ): Promise<void>;
  removeAssignee(tenderId: string, userId: string): Promise<void>;
  listAssigneeUserIds(tenderId: string): Promise<string[]>;

  findCompetitorById(id: string): Promise<{ id: string; tenderId: string } | null>;
  addCompetitor(tenderId: string, data: CreateCompetitorData): Promise<void>;
  updateCompetitor(id: string, data: UpdateCompetitorData): Promise<void>;
  deleteCompetitor(id: string): Promise<void>;

  findPinnedNote(tenderId: string, lineText: string): Promise<{ id: string } | null>;
  findPinnedNoteById(id: string): Promise<{ id: string; tenderId: string; lineText: string } | null>;
  addPinnedNote(tenderId: string, lineText: string, pinnedById: string): Promise<void>;
  removePinnedNote(id: string): Promise<void>;

  setTags(tenderId: string, tagIds: string[]): Promise<void>;

  countByStatus(businessId: string): Promise<Array<{ status: TenderStatus; count: number }>>;
  findUpcomingDeadlines(withinDays: number, businessId: string): Promise<TenderListItem[]>;
  /** Latest submission total per submitted/price-opened tender; null where none was recorded. */
  findInPlayBidTotals(businessId: string): Promise<Array<number | null>>;
  findOutcomesSince(businessId: string, since: Date): Promise<Array<{ status: TenderStatus; statusChangedAt: Date }>>;
}

export class TendersRepository implements ITendersRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findById(id: string, businessId: string): Promise<TenderDetail | null> {
    // findFirst (not findUnique) because `id` alone isn't the unique key we're
    // filtering by here — businessId must also match, and there's no
    // compound (id, businessId) unique constraint on Tender.
    return this.prisma.tender.findFirst({ where: { id, businessId }, ...tenderDetailArgs });
  }

  findByTenderNumber(tenderNumber: string, businessId: string): Promise<{ id: string } | null> {
    return this.prisma.tender.findFirst({ where: { tenderNumber, businessId }, select: { id: true } });
  }

  findForDocumentGeneration(id: string, businessId: string): Promise<TenderForDocumentGeneration | null> {
    return this.prisma.tender.findFirst({ where: { id, businessId }, ...tenderDocGenArgs });
  }

  async findMany(
    pagination: PaginationParams,
    filters: TenderFilters,
  ): Promise<{ items: TenderListItem[]; totalItems: number }> {
    const baseWhere: Prisma.TenderWhereInput = {
      businessId: filters.businessId,
      status: filters.status,
      kind: filters.kind,
      clientId: filters.clientId,
      priority: filters.priority,
      ...(filters.department ? { department: { contains: filters.department, mode: "insensitive" } } : {}),
      ...(filters.assigneeUserId ? { assignees: { some: { userId: filters.assigneeUserId } } } : {}),
      ...(filters.submissionDateFrom || filters.submissionDateTo
        ? {
            submissionDate: {
              gte: filters.submissionDateFrom,
              lte: filters.submissionDateTo,
            },
          }
        : {}),
      ...(filters.search ? tenderTextSearchWhere(filters.search) : {}),
    };

    const chipWhere = buildPrismaFilterWhere(
      filters.filters ?? [],
      TENDER_FILTER_COLUMNS,
    ) as Prisma.TenderWhereInput;
    const where: Prisma.TenderWhereInput =
      Object.keys(chipWhere).length > 0 ? { AND: [baseWhere, chipWhere] } : baseWhere;

    const orderBy = filters.sortBy
      ? TENDER_SORT_COLUMNS[filters.sortBy](filters.sortDir ?? "asc")
      : ({ createdAt: "desc" } as const);

    const [items, totalItems] = await Promise.all([
      this.prisma.tender.findMany({
        where,
        ...tenderListArgs,
        orderBy,
        ...toSkipTake(pagination),
      }),
      this.prisma.tender.count({ where }),
    ]);

    return { items, totalItems };
  }

  create(data: CreateTenderData): Promise<TenderDetail> {
    // BUDGETARY quotations have no external number to copy (unlike a real tender's government-
    // issued number) — generated the same one-shot way PO/Bill numbers already are
    // (purchase-orders.repository.ts / bills.repository.ts): no retry on collision, a random
    // 8-hex-char collision is astronomically unlikely.
    const tenderNumber =
      data.kind === "BUDGETARY"
        ? `BQ-${randomUUID().split("-")[0]!.toUpperCase()}`
        : data.tenderNumber!;
    return this.prisma.tender.create({
      data: { id: randomUUID(), ...data, tenderNumber },
      ...tenderDetailArgs,
    });
  }

  update(id: string, data: UpdateTenderData): Promise<TenderDetail> {
    return this.prisma.tender.update({ where: { id }, data, ...tenderDetailArgs });
  }

  updateStatus(id: string, data: StatusChangeData): Promise<TenderDetail> {
    const { wonItems, ...rest } = data;
    return this.prisma.tender.update({
      where: { id },
      data: { ...rest, ...(wonItems ? { wonItems: wonItems as unknown as Prisma.InputJsonValue } : {}) },
      ...tenderDetailArgs,
    });
  }

  setRatesLock(id: string, data: RatesLockData): Promise<TenderDetail> {
    return this.prisma.tender.update({ where: { id }, data, ...tenderDetailArgs });
  }

  async delete(id: string): Promise<void> {
    await this.prisma.tender.delete({ where: { id } });
  }

  findAssignee(tenderId: string, userId: string): Promise<{ id: string } | null> {
    return this.prisma.tenderAssignee.findUnique({
      where: { tenderId_userId: { tenderId, userId } },
      select: { id: true },
    });
  }

  async addAssignee(
    tenderId: string,
    userId: string,
    role: TenderAssigneeRole,
    assignedById: string,
  ): Promise<void> {
    await this.prisma.tenderAssignee.create({
      data: { id: randomUUID(), tenderId, userId, role, assignedById },
    });
  }

  async removeAssignee(tenderId: string, userId: string): Promise<void> {
    await this.prisma.tenderAssignee.delete({ where: { tenderId_userId: { tenderId, userId } } });
  }

  async listAssigneeUserIds(tenderId: string): Promise<string[]> {
    const rows = await this.prisma.tenderAssignee.findMany({
      where: { tenderId },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  findCompetitorById(id: string): Promise<{ id: string; tenderId: string } | null> {
    return this.prisma.tenderCompetitor.findUnique({
      where: { id },
      select: { id: true, tenderId: true },
    });
  }

  async addCompetitor(tenderId: string, data: CreateCompetitorData): Promise<void> {
    await this.prisma.tenderCompetitor.create({ data: { id: randomUUID(), tenderId, ...data } });
  }

  async updateCompetitor(id: string, data: UpdateCompetitorData): Promise<void> {
    await this.prisma.tenderCompetitor.update({ where: { id }, data });
  }

  async deleteCompetitor(id: string): Promise<void> {
    await this.prisma.tenderCompetitor.delete({ where: { id } });
  }

  findPinnedNote(tenderId: string, lineText: string): Promise<{ id: string } | null> {
    return this.prisma.tenderPinnedNote.findUnique({
      where: { tenderId_lineText: { tenderId, lineText } },
      select: { id: true },
    });
  }

  findPinnedNoteById(id: string): Promise<{ id: string; tenderId: string; lineText: string } | null> {
    return this.prisma.tenderPinnedNote.findUnique({
      where: { id },
      select: { id: true, tenderId: true, lineText: true },
    });
  }

  async addPinnedNote(tenderId: string, lineText: string, pinnedById: string): Promise<void> {
    await this.prisma.tenderPinnedNote.create({
      data: { id: randomUUID(), tenderId, lineText, pinnedById },
    });
  }

  async removePinnedNote(id: string): Promise<void> {
    await this.prisma.tenderPinnedNote.delete({ where: { id } });
  }

  async setTags(tenderId: string, tagIds: string[]): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.tenderTag.deleteMany({ where: { tenderId } }),
      this.prisma.tenderTag.createMany({
        data: tagIds.map((tagId) => ({ id: randomUUID(), tenderId, tagId })),
      }),
    ]);
  }

  async countByStatus(businessId: string): Promise<Array<{ status: TenderStatus; count: number }>> {
    // Budgetary quotations aren't part of the real tender pipeline — exclude them the same way
    // the default tenders list view already does, so dashboard stats aren't inflated by them.
    const rows = await this.prisma.tender.groupBy({
      by: ["status"],
      where: { businessId, kind: "TENDER" },
      _count: { _all: true },
    });
    return rows.map((row) => ({ status: row.status, count: row._count._all }));
  }

  findUpcomingDeadlines(withinDays: number, businessId: string): Promise<TenderListItem[]> {
    const now = new Date();
    const until = new Date(now.getTime() + withinDays * 24 * 60 * 60 * 1000);
    return this.prisma.tender.findMany({
      where: {
        businessId,
        submissionDate: { gte: now, lte: until },
        status: { notIn: ["WON", "LOST", "CANCELLED"] },
      },
      ...tenderListArgs,
      orderBy: { submissionDate: "asc" },
      take: 10,
    });
  }

  async findInPlayBidTotals(businessId: string): Promise<Array<number | null>> {
    const rows = await this.prisma.tender.findMany({
      where: { businessId, kind: "TENDER", status: { in: ["SUBMITTED", "PRICE_OPENED"] } },
      select: { submissions: { select: { totalAmount: true }, orderBy: { number: "desc" }, take: 1 } },
    });
    return rows.map((row) => row.submissions[0]?.totalAmount ?? null);
  }

  findOutcomesSince(businessId: string, since: Date): Promise<Array<{ status: TenderStatus; statusChangedAt: Date }>> {
    // statusChangedAt of a tender that is still Won/Lost is the day that outcome was recorded.
    return this.prisma.tender.findMany({
      where: { businessId, kind: "TENDER", status: { in: ["WON", "LOST"] }, statusChangedAt: { gte: since } },
      select: { status: true, statusChangedAt: true },
    });
  }
}
