import { beforeEach, describe, expect, it, vi } from "vitest";

const { generateJsonMock } = vi.hoisted(() => ({ generateJsonMock: vi.fn() }));
vi.mock("../../../infra/llm/ollama.client.js", () => ({
  embed: vi.fn(),
  generateJson: generateJsonMock,
}));

import { ConflictError, NotFoundError } from "../../../core/errors/HttpErrors.js";
import type { AuditService } from "../../audit/audit.service.js";
import type { CategoriesService } from "../../categories/categories.service.js";
import type { IHsnClassifier } from "../../classification/classification.service.js";
import type { IHistoricalRatesRepository } from "../../rates/rates.repository.js";
import type { RfqService } from "../../rfq/rfq.service.js";
import type {
  BoqNameRow,
  ConfirmedMatchRow,
  IItemsRepository,
  ItemForClassify,
  ItemQuoteRow,
  ItemRow,
  NearestConfirmedMatch,
  BoqLineForHistory,
  StatementRateRow,
  UnlinkedRfqItem,
} from "../items.repository.js";
import { ItemsService } from "../items.service.js";

const BUSINESS_ID = "business-1";

type StoredItem = ItemRow & { businessId: string };

class FakeItemsRepository implements IItemsRepository {
  items = new Map<string, StoredItem>();
  itemForClassify: ItemForClassify | null = null;
  confirmedForMatch: ConfirmedMatchRow[] = [];
  nearestMatches: NearestConfirmedMatch[] = [];

  boqLines = new Map<string, BoqLineForHistory>();
  statementRows: StatementRateRow[] = [];

  findBoqLine(boqItemId: string): Promise<BoqLineForHistory | null> {
    return Promise.resolve(this.boqLines.get(boqItemId) ?? null);
  }

  findStatementRateRows(): Promise<StatementRateRow[]> {
    return Promise.resolve(this.statementRows);
  }

  findUnlinkedRfqItems(): Promise<UnlinkedRfqItem[]> {
    return Promise.resolve([]);
  }

  findBoqNames(): Promise<BoqNameRow[]> {
    return Promise.resolve([]);
  }

  findOrCreateItem(): Promise<{ id: string }> {
    throw new Error("not used in this test");
  }

  linkRfqItems(): Promise<void> {
    return Promise.resolve();
  }

  findItems(): Promise<ItemRow[]> {
    return Promise.resolve([...this.items.values()]);
  }

  findQuoteRowsForItems(): Promise<ItemQuoteRow[]> {
    return Promise.resolve([]);
  }

  findById(id: string, businessId: string): Promise<ItemRow | null> {
    const item = this.items.get(id);
    return Promise.resolve(item && item.businessId === businessId ? item : null);
  }

  findByCanonicalName(businessId: string, canonicalName: string): Promise<{ id: string } | null> {
    const match = [...this.items.values()].find(
      (i) => i.businessId === businessId && i.canonicalName === canonicalName,
    );
    return Promise.resolve(match ? { id: match.id } : null);
  }

  renameItem(id: string, canonicalName: string): Promise<void> {
    const item = this.items.get(id);
    if (item) item.canonicalName = canonicalName;
    return Promise.resolve();
  }

  updateCategory(
    id: string,
    categoryId: string | null,
    confirmed: boolean,
    aiConfidence: number | null,
    needsReview: boolean,
  ): Promise<void> {
    const item = this.items.get(id);
    if (item) {
      item.categoryId = categoryId;
      item.categoryConfirmed = confirmed;
      item.aiConfidence = aiConfidence;
      item.needsReview = needsReview;
    }
    return Promise.resolve();
  }

  findUnclassified(): Promise<ItemForClassify[]> {
    return Promise.resolve([]);
  }

  countUnclassified(): Promise<number> {
    return Promise.resolve(0);
  }

  getForClassify(): Promise<ItemForClassify | null> {
    return Promise.resolve(this.itemForClassify);
  }

  setEmbedding(): Promise<void> {
    return Promise.resolve();
  }

  findConfirmedForMatch(): Promise<ConfirmedMatchRow[]> {
    return Promise.resolve(this.confirmedForMatch);
  }

  findNearestConfirmedMatch(): Promise<NearestConfirmedMatch[]> {
    return Promise.resolve(this.nearestMatches);
  }
}

function makeItem(overrides: {
  id: string;
  canonicalName: string;
  businessId?: string;
}): StoredItem {
  return {
    businessId: BUSINESS_ID,
    unit: null,
    categoryId: null,
    categoryConfirmed: false,
    aiConfidence: null,
    needsReview: false,
    ...overrides,
  };
}

/** Stands in for the trained HSN classifier; off by default so each test states its path. */
class FakeClassifier {
  available = false;
  result = {
    headingCode: "7307" as string | null,
    chapterCode: "73" as string | null,
    similarity: 0.8,
    margin: 0.2,
    confidence: 0.6,
    abstained: false,
    alternatives: [] as [],
  };
  calls: string[] = [];

  async isAvailable() {
    return this.available;
  }

  async classify(text: string) {
    this.calls.push(text);
    return this.result;
  }
}

describe("ItemsService.renameItem", () => {
  let repository: FakeItemsRepository;
  let service: ItemsService;
  let ratesRepository: { findByItem: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    repository = new FakeItemsRepository();
    ratesRepository = { findByItem: vi.fn().mockResolvedValue([]) };
    const rfqService = {
      listItemPrices: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
    } as unknown as RfqService;
    const categoriesService = {
      getPathMap: vi.fn().mockResolvedValue(new Map<string, string>()),
    } as unknown as CategoriesService;
    const auditService = { log: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    service = new ItemsService(
      repository,
      rfqService,
      categoriesService,
      auditService,
      new FakeClassifier() as unknown as IHsnClassifier,
      ratesRepository as unknown as IHistoricalRatesRepository,
    );
  });

  describe("getRateHistory", () => {
    const competitorRow = (overrides: {
      description: string;
      itemCode: string;
      rate: number;
      openedAt: string;
      isUs?: boolean;
      tenderId?: string;
    }) => ({
      basicRate: overrides.rate,
      unit: "M",
      itemCode: overrides.itemCode,
      boqItem: { description: overrides.description, rfqItems: [] },
      bid: {
        isUs: overrides.isUs ?? false,
        competitor: { name: overrides.isUs ? "Our firm" : "Rival Traders" },
        statement: {
          openedAt: new Date(overrides.openedAt),
          tender: { id: overrides.tenderId ?? "t-1", tenderNumber: "TND-1" },
        },
      },
    });

    beforeEach(() => {
      repository.items.set("item-1", makeItem({ id: "item-1", canonicalName: "Copper Cable 4C" }));
      ratesRepository.findByItem.mockResolvedValue([
        {
          kind: "VENDOR",
          rate: 90,
          unit: "M",
          effectiveDate: new Date("2026-10-01"),
          vendor: { id: "v1", name: "Acme" },
          sourceTenderId: null,
          tenderNumber: null,
        },
      ]);
      repository.statementRows = [
        // Matched by the line's description...
        competitorRow({ description: "Copper  Cable 4C", itemCode: "111", rate: 120, openedAt: "2026-11-01" }),
        // ...and this one only by sharing its client item code.
        competitorRow({ description: "CABLE CU 4 CORE", itemCode: "111", rate: 110, openedAt: "2026-09-01" }),
        competitorRow({ description: "Steel pipe", itemCode: "222", rate: 5, openedAt: "2026-09-01" }),
      ];
    });

    it("merges vendor and competitor rates for an item, oldest first", async () => {
      const history = await service.getRateHistory({ itemId: "item-1" }, BUSINESS_ID, true);

      expect(history.points.map((p) => [p.source, p.party, p.rate])).toEqual([
        ["COMPETITOR", "Rival Traders", 110],
        ["VENDOR", "Acme", 90],
        ["COMPETITOR", "Rival Traders", 120],
      ]);
    });

    it("counts our bid from a statement only where the tender has no saved rate of ours", async () => {
      const ours = { description: "Copper Cable 4C", itemCode: "111", openedAt: "2026-11-05", isUs: true };
      repository.statementRows = [
        competitorRow({ ...ours, rate: 95, tenderId: "t-saved" }),
        competitorRow({ ...ours, rate: 97, tenderId: "t-unsaved" }),
      ];
      ratesRepository.findByItem.mockResolvedValue([
        {
          kind: "OWN",
          rate: 99,
          unit: "M",
          effectiveDate: new Date("2026-11-02"),
          vendor: null,
          sourceTenderId: "t-saved",
          tenderNumber: "TND-SAVED",
        },
      ]);

      const history = await service.getRateHistory({ itemId: "item-1" }, BUSINESS_ID, true);

      expect(history.points.map((p) => [p.source, p.party, p.rate, p.tenderId])).toEqual([
        ["OWN", null, 99, "t-saved"],
        ["OWN", null, 97, "t-unsaved"],
      ]);
    });

    it("leaves competitor rates out without permission", async () => {
      const history = await service.getRateHistory({ itemId: "item-1" }, BUSINESS_ID, false);

      expect(history.points.map((p) => p.source)).toEqual(["VENDOR"]);
    });

    it("finds a tender line's item by its exact name when no RFQ links it", async () => {
      repository.boqLines.set("line-1", {
        description: " Copper Cable  4C ",
        unit: "M",
        itemCode: null,
        rfqItems: [],
      });

      const history = await service.getRateHistory({ boqItemId: "line-1" }, BUSINESS_ID, true);

      expect(history.itemId).toBe("item-1");
      expect(history.points).toHaveLength(3);
    });

    it("still matches competitor rates by item code for a line with no inventory item", async () => {
      repository.boqLines.set("line-2", { description: "Brand new part", unit: "NOS", itemCode: "222", rfqItems: [] });

      const history = await service.getRateHistory({ boqItemId: "line-2" }, BUSINESS_ID, true);

      expect(history).toMatchObject({ itemId: null, name: "Brand new part" });
      expect(history.points.map((p) => p.rate)).toEqual([5]);
    });

    it("rejects a tender line from another business", async () => {
      await expect(service.getRateHistory({ boqItemId: "missing" }, BUSINESS_ID, true)).rejects.toThrow(
        "Tender line not found",
      );
    });
  });

  it("getItemDetail splits vendor and own rates newest first", async () => {
    const item = makeItem({ id: "item-1", canonicalName: "OPC Cement" });
    repository.items.set(item.id, item);
    const base = { itemId: "item-1", businessId: BUSINESS_ID, rfqQuote: null, vendor: null, tenderNumber: null, sourceTenderId: null };
    ratesRepository.findByItem.mockResolvedValue([
      { ...base, id: "own-2", kind: "OWN", rate: 437, baseRate: 380, markupPercent: 15, effectiveDate: new Date("2026-11-02"), sourceTenderId: "t-2", tenderNumber: "TND-2", isDefault: false },
      {
        ...base,
        id: "v-1",
        kind: "VENDOR",
        rate: 380,
        baseRate: null,
        markupPercent: null,
        effectiveDate: new Date("2026-11-01"),
        isDefault: true,
        vendorId: "vendor-a",
        vendor: { id: "vendor-a", name: "Vendor A" },
        rfqQuote: { make: "ACC", model: "OPC53", rfqItem: { rfqId: "rfq-1" } },
      },
      { ...base, id: "own-1", kind: "OWN", rate: 420, baseRate: null, markupPercent: null, effectiveDate: new Date("2026-10-01"), sourceTenderId: "t-1", tenderNumber: "TND-1", isDefault: false },
    ]);

    const detail = await service.getItemDetail("item-1", BUSINESS_ID);

    expect(detail.vendorRates).toEqual([
      {
        id: "v-1",
        rate: 380,
        effectiveDate: "2026-11-01T00:00:00.000Z",
        vendorId: "vendor-a",
        vendorName: "Vendor A",
        rfqId: "rfq-1",
        make: "ACC",
        model: "OPC53",
        isDefault: true,
      },
    ]);
    expect(detail.ownRates.map((r) => [r.id, r.tenderNumber, r.tenderId])).toEqual([
      ["own-2", "TND-2", "t-2"],
      ["own-1", "TND-1", "t-1"],
    ]);
    expect(detail.ownRates[0]).toMatchObject({ rate: 437, baseRate: 380, markupPercent: 15 });
    expect(ratesRepository.findByItem).toHaveBeenCalledWith("item-1", BUSINESS_ID);
  });

  it("renames the item when the new name is free", async () => {
    const item = makeItem({ id: "item-1", canonicalName: "FKM O-Ring 42x58x8" });
    repository.items.set(item.id, item);

    const result = await service.renameItem("item-1", BUSINESS_ID, "FKM O-Ring 42x58x8mm 80SH");

    expect(result.canonicalName).toBe("FKM O-Ring 42x58x8mm 80SH");
    expect(repository.items.get("item-1")!.canonicalName).toBe("FKM O-Ring 42x58x8mm 80SH");
  });

  it("collapses whitespace like deriveCanonicalName does", async () => {
    const item = makeItem({ id: "item-1", canonicalName: "Old Name" });
    repository.items.set(item.id, item);

    const result = await service.renameItem("item-1", BUSINESS_ID, "  New   Name  ");

    expect(result.canonicalName).toBe("New Name");
  });

  it("rejects a rename that collides with a different item's name", async () => {
    const a = makeItem({ id: "item-a", canonicalName: "O-Ring A" });
    const b = makeItem({ id: "item-b", canonicalName: "O-Ring B" });
    repository.items.set(a.id, a);
    repository.items.set(b.id, b);

    await expect(service.renameItem("item-a", BUSINESS_ID, "O-Ring B")).rejects.toThrow(ConflictError);
    // Unchanged — the rejected rename must not have gone through.
    expect(repository.items.get("item-a")!.canonicalName).toBe("O-Ring A");
  });

  it("allows renaming to the item's own current name (not a false collision)", async () => {
    const item = makeItem({ id: "item-1", canonicalName: "Same Name" });
    repository.items.set(item.id, item);

    const result = await service.renameItem("item-1", BUSINESS_ID, "Same Name");

    expect(result.canonicalName).toBe("Same Name");
  });

  it("throws NotFoundError for an item outside the caller's business", async () => {
    const item = makeItem({ id: "item-1", canonicalName: "Name", businessId: "other-business" });
    repository.items.set(item.id, item);

    await expect(service.renameItem("item-1", BUSINESS_ID, "New Name")).rejects.toThrow(NotFoundError);
  });
});

const ACTOR_ID = "user-1";


describe("ItemsService classification audit logging", () => {
  let repository: FakeItemsRepository;
  let auditLog: ReturnType<typeof vi.fn>;
  let service: ItemsService;
  let classifier: FakeClassifier;

  beforeEach(() => {
    generateJsonMock.mockReset();
    repository = new FakeItemsRepository();
    classifier = new FakeClassifier();
    const rfqService = {
      listItemPrices: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
    } as unknown as RfqService;
    const categoriesService = {
      getLeaves: vi
        .fn()
        .mockResolvedValue([
          { id: "cat-1", name: "Piping", path: "Plumbing > Piping", code: "7307" },
        ]),
      getPathMap: vi.fn().mockResolvedValue(new Map([["cat-1", "Plumbing > Piping"]])),
    } as unknown as CategoriesService;
    auditLog = vi.fn().mockResolvedValue(undefined);
    const auditService = { log: auditLog } as unknown as AuditService;
    service = new ItemsService(
      repository,
      rfqService,
      categoriesService,
      auditService,
      classifier as unknown as IHsnClassifier,
      { findByItem: vi.fn().mockResolvedValue([]) } as unknown as IHistoricalRatesRepository,
    );
  });

  it("logs a sibling-reuse decision without calling the LLM", async () => {
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "FKM O-Ring 42x58x8" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "FKM O-Ring 42x58x8",
      unit: "nos",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    repository.nearestMatches = [
      {
        id: "item-sibling",
        categoryId: "cat-1",
        canonicalName: "FKM O-Ring 42x58x8",
        unit: "nos",
        similarity: 0.999,
      },
    ];

    await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(generateJsonMock).not.toHaveBeenCalled();
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ACTOR_ID,
        action: "ITEM_CLASSIFIED",
        entityType: "Item",
        entityId: "item-new",
        metadata: expect.objectContaining({
          path: "sibling_reuse",
          categoryId: "cat-1",
          matchedItemId: "item-sibling",
          matchedCanonicalName: "FKM O-Ring 42x58x8",
        }),
      }),
    );
  });

  it("reuses a qualifying sibling ranked below the nearest candidate, without calling the LLM", async () => {
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "PU Tube ID 4 OD 6" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "PU Tube ID 4 OD 6",
      unit: "M",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    // #1 by cosine is a different size (fails sameSpec); #2 is the true match.
    repository.nearestMatches = [
      { id: "item-wrong-size", categoryId: "cat-1", canonicalName: "PU Tube ID 7 OD 10", unit: "M", similarity: 0.995 },
      { id: "item-sibling", categoryId: "cat-1", canonicalName: "PU Tube ID 4 OD 6", unit: "M", similarity: 0.99 },
    ];

    await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(generateJsonMock).not.toHaveBeenCalled();
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          path: "sibling_reuse",
          categoryId: "cat-1",
          matchedItemId: "item-sibling",
          matchedCanonicalName: "PU Tube ID 4 OD 6",
        }),
      }),
    );
  });

  it("logs an LLM decision, including which model and how many examples grounded it", async () => {
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "Widget Type Z" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "Widget Type Z",
      unit: "nos",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    // No close-enough sibling — forces the LLM path.
    repository.nearestMatches = [
      { id: "item-far", categoryId: "cat-1", canonicalName: "Something Else", unit: "nos", similarity: 0.2 },
    ];
    generateJsonMock.mockResolvedValue({ categoryId: "cat-1", confidence: 0.7 });

    await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(generateJsonMock).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ACTOR_ID,
        action: "ITEM_CLASSIFIED",
        entityType: "Item",
        entityId: "item-new",
        metadata: expect.objectContaining({
          path: "llm",
          categoryId: "cat-1",
          exampleCount: 1,
          candidateCount: 1,
        }),
      }),
    );
  });

  it("flags needsReview when the LLM is confident but the nearest known item is a weak match", async () => {
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "PVC Insulation Tape" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "PVC Insulation Tape",
      unit: "roll",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    repository.nearestMatches = [
      { id: "item-far", categoryId: "cat-1", canonicalName: "PVC Pipe 50mm", unit: "meter", similarity: 0.54 },
    ];
    generateJsonMock.mockResolvedValue({ categoryId: "cat-1", confidence: 0.9 });

    const result = await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(result.needsReview).toBe(true);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ needsReview: true }) }),
    );
  });

  it("does not flag needsReview when the nearest known item is a reasonably close match", async () => {
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "Widget Type Z" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "Widget Type Z",
      unit: "nos",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    repository.nearestMatches = [
      { id: "item-close", categoryId: "cat-1", canonicalName: "Widget Type Y", unit: "nos", similarity: 0.75 },
    ];
    generateJsonMock.mockResolvedValue({ categoryId: "cat-1", confidence: 0.9 });

    const result = await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(result.needsReview).toBe(false);
  });

  it("classifies with the trained model instead of listing every category in a prompt", async () => {
    // buildClassifyPrompt renders every leaf id and path into the prompt. That was workable at the
    // old 38-leaf trade tree and is not at 1,301 tariff headings with UUIDs, where it answered
    // "Wood and articles of wood" for a spring steel washer.
    classifier.available = true;
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "MS Socket 15mm" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "MS Socket 15mm",
      unit: "nos",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    repository.nearestMatches = [];

    const result = await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(classifier.calls).toContain("MS Socket 15mm");
    expect(generateJsonMock).not.toHaveBeenCalled();
    expect(result.categoryId).toBe("cat-1");
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ path: "classifier", categoryId: "cat-1" }),
      }),
    );
  });

  it("suggests no category when the classifier abstains", async () => {
    classifier.available = true;
    classifier.result = {
      headingCode: null,
      chapterCode: null,
      similarity: 0.3,
      margin: 0.001,
      confidence: 0.003,
      abstained: true,
      alternatives: [],
    };
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "Unrecognisable thing" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "Unrecognisable thing",
      unit: "nos",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    repository.nearestMatches = [];

    const result = await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(result.categoryId).toBeNull();
    expect(generateJsonMock).not.toHaveBeenCalled();
  });

  it("suggests no category when the classifier picks a heading no category carries", async () => {
    // The taxonomy and the model are rebuilt from the same sheet, so this should not happen — but
    // inventing a category id, or reaching for the LLM, would both be worse than saying nothing.
    classifier.available = true;
    classifier.result = { ...classifier.result, headingCode: "9999", chapterCode: "99", abstained: false };
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "Something odd" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "Something odd",
      unit: "nos",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    repository.nearestMatches = [];

    const result = await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(result.categoryId).toBeNull();
    expect(generateJsonMock).not.toHaveBeenCalled();
  });

  it("still prefers a confirmed sibling over the classifier", async () => {
    // Rung 1 is a human decision already made for this exact item; the model never overrides it.
    classifier.available = true;
    repository.items.set("item-new", makeItem({ id: "item-new", canonicalName: "FKM O-Ring 42x58x8" }));
    repository.itemForClassify = {
      id: "item-new",
      canonicalName: "FKM O-Ring 42x58x8",
      unit: "nos",
      embedding: [0.1, 0.2],
      embeddedAt: new Date(),
    };
    repository.nearestMatches = [
      {
        id: "item-sibling",
        categoryId: "cat-1",
        canonicalName: "FKM O-Ring 42x58x8",
        unit: "nos",
        similarity: 0.999,
      },
    ];

    await service.classifyItem("item-new", BUSINESS_ID, ACTOR_ID);

    expect(classifier.calls).toHaveLength(0);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ path: "sibling_reuse" }) }),
    );
  });
});
