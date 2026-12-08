import { randomUUID } from "node:crypto";

import { prisma } from "@bmp/database";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../../app.js";
import {
  cleanupIntegrationTestUser,
  createIntegrationTestUser,
  type IntegrationTestUser,
  switchToSecondBusiness,
  TEST_PASSWORD,
} from "../../../shared/test-utils/integration-auth.js";

/**
 * Requires a real Postgres + Redis reachable via .env.test, migrated
 * (`pnpm db:migrate` against the test database). Run via
 * `pnpm --filter @bmp/server test` after `docker compose up`.
 */
describe("Tender workflow (integration)", () => {
  const app = createApp();
  let testUser: IntegrationTestUser;
  let accessToken: string;
  let userId: string;
  let organizationId: string;

  beforeAll(async () => {
    testUser = await createIntegrationTestUser(app);
    accessToken = testUser.accessToken;
    userId = testUser.userId;

    const org = await prisma.organization.create({
      data: {
        id: randomUUID(),
        name: `Integration Client ${randomUUID()}`,
        type: "GOVERNMENT",
        createdById: userId,
      },
    });
    organizationId = org.id;
  });

  afterAll(async () => {
    await prisma.tender.deleteMany({ where: { createdById: userId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await cleanupIntegrationTestUser(testUser);
    await prisma.$disconnect();
  });

  async function lockRates(tenderId: string): Promise<void> {
    const response = await request(app)
      .put(`/api/v1/tenders/${tenderId}/rates-lock`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ locked: true });
    expect(response.status).toBe(200);
  }

  it("lock → submit gating", async () => {
    const createResponse = await request(app)
      .post("/api/v1/tenders")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        tenderNumber: `TND-${randomUUID().slice(0, 8)}`,
        title: "Gated Tender",
        clientId: organizationId,
        submissionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    expect(createResponse.status).toBe(201);
    const tenderId = createResponse.body.data.id as string;

    const unlockedSubmit = await request(app)
      .patch(`/api/v1/tenders/${tenderId}/status`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ status: "SUBMITTED", submissionReference: "ABC/123" });
    expect(unlockedSubmit.status).toBe(400);

    await lockRates(tenderId);
    const submit = await request(app)
      .patch(`/api/v1/tenders/${tenderId}/status`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ status: "SUBMITTED", submissionReference: "ABC/123" });
    expect(submit.status).toBe(200);

    const unlockWhileSubmitted = await request(app)
      .put(`/api/v1/tenders/${tenderId}/rates-lock`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ locked: false });
    expect(unlockWhileSubmitted.status).toBe(409);

    const fetched = await request(app).get(`/api/v1/tenders/${tenderId}`).set("Authorization", `Bearer ${accessToken}`);
    expect(fetched.body.data.submissionReference).toBe("ABC/123");
    expect(fetched.body.data.ratesLockedAt).not.toBeNull();
  });

  it("allows the same tender number in two businesses but not twice in one", async () => {
    const body = { tenderNumber: `TND-${randomUUID().slice(0, 8)}`, title: "Shared RFx", clientId: organizationId };
    const create = (token: string) =>
      request(app).post("/api/v1/tenders").set("Authorization", `Bearer ${token}`).send(body);

    expect((await create(accessToken)).status).toBe(201);
    expect((await create(accessToken)).status).toBe(409);
    expect((await create(await switchToSecondBusiness(app, testUser))).status).toBe(201);
    // Later tests expect the second business to have no tenders.
    await prisma.tender.deleteMany({ where: { tenderNumber: body.tenderNumber } });
  });

  it("two submissions produce a readable change log", async () => {
    const createResponse = await request(app)
      .post("/api/v1/tenders")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        tenderNumber: `TND-${randomUUID().slice(0, 8)}`,
        title: "Change Log Tender",
        clientId: organizationId,
        submissionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    const tenderId = createResponse.body.data.id as string;
    const added = await request(app)
      .post(`/api/v1/tenders/${tenderId}/boq/items`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ description: "XLPE Cable 4C x16", unit: "m", quantity: 10, rate: 437 });
    expect(added.status).toBe(201);
    const boqItemId = added.body.data.items[0].id as string;
    const status = (body: object) =>
      request(app).patch(`/api/v1/tenders/${tenderId}/status`).set("Authorization", `Bearer ${accessToken}`).send(body);
    const lock = (locked: boolean) =>
      request(app)
        .put(`/api/v1/tenders/${tenderId}/rates-lock`)
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ locked });

    await lock(true);
    expect((await status({ status: "SUBMITTED", submissionReference: "A" })).status).toBe(200);
    expect((await status({ status: "DRAFT", remarks: "Re-pricing" })).status).toBe(200);
    await lock(false);
    const patched = await request(app)
      .patch(`/api/v1/boq-items/${boqItemId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ rate: 415 });
    expect(patched.status).toBe(200);
    await lock(true);
    expect((await status({ status: "SUBMITTED", submissionReference: "B" })).status).toBe(200);

    const history = await request(app)
      .get(`/api/v1/tenders/${tenderId}/status-history`)
      .set("Authorization", `Bearer ${accessToken}`);
    const newest = history.body.data.items[0];
    expect(newest.submission.number).toBe(2);
    expect(newest.submission.summary).toContain("(was A)");
    expect(newest.submission.summary).toContain("Rates changed (1):");
    expect(newest.submission.summary).toContain("₹437.00 → ₹415.00");
  });

  it("creates a tender, advances its status through valid transitions, and records history", async () => {
    const createResponse = await request(app)
      .post("/api/v1/tenders")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        tenderNumber: `TND-${randomUUID().slice(0, 8)}`,
        title: "Integration Test Tender",
        department: "PWD",
        clientId: organizationId,
        type: "OPEN",
        category: "ROAD",
        location: "Test City",
        state: "Test State",
        estimatedCost: 500000,
        submissionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });

    expect(createResponse.status).toBe(201);
    const tenderId = createResponse.body.data.id as string;
    expect(createResponse.body.data.status).toBe("DRAFT");

    await lockRates(tenderId);
    const firstTransition = await request(app)
      .patch(`/api/v1/tenders/${tenderId}/status`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ status: "SUBMITTED", submissionReference: "REF-1" });
    expect(firstTransition.status).toBe(200);
    expect(firstTransition.body.data.status).toBe("SUBMITTED");

    const secondTransition = await request(app)
      .patch(`/api/v1/tenders/${tenderId}/status`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ status: "WON" });
    expect(secondTransition.status).toBe(200);
    expect(secondTransition.body.data.status).toBe("WON");

    const illegalTransition = await request(app)
      .patch(`/api/v1/tenders/${tenderId}/status`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ status: "CANCELLED" });
    expect(illegalTransition.status).toBe(400);

    const historyResponse = await request(app)
      .get(`/api/v1/tenders/${tenderId}/status-history`)
      .set("Authorization", `Bearer ${accessToken}`);
    expect(historyResponse.status).toBe(200);

    const entries = historyResponse.body.data.items as Array<{ toStatus: string }>;
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.toStatus)).toEqual(["WON", "SUBMITTED"]);
  });

  it("rejects deleting a tender that is no longer in Draft status", async () => {
    const createResponse = await request(app)
      .post("/api/v1/tenders")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        tenderNumber: `TND-${randomUUID().slice(0, 8)}`,
        title: "Non-deletable Tender",
        department: "PWD",
        clientId: organizationId,
        type: "OPEN",
        category: "ROAD",
        location: "Test City",
        state: "Test State",
        estimatedCost: 250000,
        submissionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    const tenderId = createResponse.body.data.id as string;

    await lockRates(tenderId);
    await request(app)
      .patch(`/api/v1/tenders/${tenderId}/status`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ status: "SUBMITTED", submissionReference: "REF-1" });

    const deleteResponse = await request(app)
      .delete(`/api/v1/tenders/${tenderId}`)
      .set("Authorization", `Bearer ${accessToken}`);
    expect(deleteResponse.status).toBe(409);
  });

  it("does not return another business's tenders", async () => {
    const otherLogin = await request(app).post("/api/v1/auth/login").send({
      email: testUser.email,
      password: TEST_PASSWORD,
    });
    // switch to the second business this same test user also belongs to
    const switchResponse = await request(app)
      .post("/api/v1/auth/switch-business")
      .set("Authorization", `Bearer ${otherLogin.body.data.accessToken}`)
      .send({ businessId: testUser.secondBusinessId });
    const secondBusinessToken = switchResponse.body.data.accessToken as string;

    const createResponse = await request(app)
      .post("/api/v1/tenders")
      .set("Authorization", `Bearer ${accessToken}`) // first business
      .send({
        tenderNumber: `TND-${randomUUID().slice(0, 8)}`,
        title: "Isolation Test Tender",
        department: "PWD",
        clientId: organizationId,
        type: "OPEN",
        category: "ROAD",
        location: "Test City",
        state: "Test State",
        estimatedCost: 500000,
        submissionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    const tenderId = createResponse.body.data.id as string;

    const listResponse = await request(app)
      .get("/api/v1/tenders")
      .set("Authorization", `Bearer ${secondBusinessToken}`);

    expect(listResponse.body.data.items.map((t: { id: string }) => t.id)).not.toContain(tenderId);
  });

  it("does not include another business's tenders in dashboard stats", async () => {
    const otherLogin = await request(app).post("/api/v1/auth/login").send({
      email: testUser.email,
      password: TEST_PASSWORD,
    });
    const switchResponse = await request(app)
      .post("/api/v1/auth/switch-business")
      .set("Authorization", `Bearer ${otherLogin.body.data.accessToken}`)
      .send({ businessId: testUser.secondBusinessId });
    const secondBusinessToken = switchResponse.body.data.accessToken as string;

    const createResponse = await request(app)
      .post("/api/v1/tenders")
      .set("Authorization", `Bearer ${accessToken}`) // first business
      .send({
        tenderNumber: `TND-${randomUUID().slice(0, 8)}`,
        title: "Dashboard Isolation Test Tender",
        department: "PWD",
        clientId: organizationId,
        type: "OPEN",
        category: "ROAD",
        location: "Test City",
        state: "Test State",
        estimatedCost: 500000,
        submissionDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
      });
    const tenderId = createResponse.body.data.id as string;

    const secondBusinessStats = await request(app)
      .get("/api/v1/tenders/dashboard-stats")
      .set("Authorization", `Bearer ${secondBusinessToken}`);
    expect(secondBusinessStats.status).toBe(200);
    // The second business has no tenders of its own — first business's
    // counts/upcoming deadlines (including the tender just created) must
    // not leak into it.
    expect(secondBusinessStats.body.data.totalActive).toBe(0);
    expect(
      secondBusinessStats.body.data.upcomingDeadlines.map((t: { id: string }) => t.id),
    ).not.toContain(tenderId);
    expect(secondBusinessStats.body.data.bidsInPlay).toEqual({ count: 0, value: 0, unrecordedCount: 0 });
    expect(secondBusinessStats.body.data.outcomesByMonth).toHaveLength(12);

    const firstBusinessStats = await request(app)
      .get("/api/v1/tenders/dashboard-stats")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(firstBusinessStats.status).toBe(200);
    expect(
      firstBusinessStats.body.data.upcomingDeadlines.map((t: { id: string }) => t.id),
    ).toContain(tenderId);
  });

  describe("budgetary quotations", () => {
    it("auto-generates a BQ-prefixed tenderNumber and omits it from the request", async () => {
      const createResponse = await request(app)
        .post("/api/v1/tenders")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          title: "Rough estimate for client",
          clientId: organizationId,
          kind: "BUDGETARY",
        });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.data.tenderNumber).toMatch(/^BQ-[0-9A-F]{8}$/);
      expect(createResponse.body.data.kind).toBe("BUDGETARY");
    });

    it("defaults GET /tenders to real tenders only when kind is specified", async () => {
      const budgetaryResponse = await request(app)
        .post("/api/v1/tenders")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ title: "Budgetary for filter test", clientId: organizationId, kind: "BUDGETARY" });
      const budgetaryId = budgetaryResponse.body.data.id as string;

      const listResponse = await request(app)
        .get("/api/v1/tenders")
        .query({ kind: "TENDER" })
        .set("Authorization", `Bearer ${accessToken}`);

      expect(listResponse.status).toBe(200);
      expect(
        listResponse.body.data.items.map((t: { id: string }) => t.id),
      ).not.toContain(budgetaryId);
    });

    it("links a real tender to a same-client budgetary quotation via PATCH", async () => {
      const budgetaryResponse = await request(app)
        .post("/api/v1/tenders")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ title: "Budgetary to link", clientId: organizationId, kind: "BUDGETARY" });
      const budgetaryId = budgetaryResponse.body.data.id as string;

      const realResponse = await request(app)
        .post("/api/v1/tenders")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          tenderNumber: `TND-${randomUUID().slice(0, 8)}`,
          title: "Real tender to link",
          clientId: organizationId,
        });
      const realTenderId = realResponse.body.data.id as string;

      const patchResponse = await request(app)
        .patch(`/api/v1/tenders/${realTenderId}`)
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ convertedFromId: budgetaryId });

      expect(patchResponse.status).toBe(200);
      expect(patchResponse.body.data.convertedFrom.id).toBe(budgetaryId);
    });
  });

  describe("filtering and sorting", () => {
    let alphaId: string;
    let betaId: string;

    beforeAll(async () => {
      const createAlpha = await request(app)
        .post("/api/v1/tenders")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          tenderNumber: `FLT-A-${randomUUID().slice(0, 8)}`,
          title: "Filter Test Alpha",
          department: "PWD",
          clientId: organizationId,
          type: "OPEN",
          category: "ROAD",
          location: "City Center",
          state: "Maharashtra",
          estimatedCost: 1_000_000,
          submissionDate: new Date().toISOString(),
          priority: "HIGH",
          evaluationCriteria: "INDIVIDUAL",
        });
      alphaId = createAlpha.body.data.id;

      const createBeta = await request(app)
        .post("/api/v1/tenders")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          tenderNumber: `FLT-B-${randomUUID().slice(0, 8)}`,
          title: "Filter Test Beta",
          department: "PWD",
          clientId: organizationId,
          type: "OPEN",
          category: "ROAD",
          location: "City Center",
          state: "Maharashtra",
          estimatedCost: 1_000_000,
          submissionDate: new Date().toISOString(),
          priority: "LOW",
        });
      betaId = createBeta.body.data.id;
    });

    it("filters tenders by a chip condition on priority", async () => {
      const filters = JSON.stringify([{ columnKey: "priority", operator: "is", value: "HIGH" }]);
      const response = await request(app)
        .get("/api/v1/tenders")
        .query({ filters, pageSize: 100 })
        .set("Authorization", `Bearer ${accessToken}`);
      expect(response.status).toBe(200);
      const ids = response.body.data.items.map((t: { id: string }) => t.id);
      expect(ids).toContain(alphaId);
      expect(ids).not.toContain(betaId);
    });

    it("filters tenders with a text 'contains' condition on title", async () => {
      const filters = JSON.stringify([{ columnKey: "title", operator: "contains", value: "Beta" }]);
      const response = await request(app)
        .get("/api/v1/tenders")
        .query({ filters, pageSize: 100 })
        .set("Authorization", `Bearer ${accessToken}`);
      const ids = response.body.data.items.map((t: { id: string }) => t.id);
      expect(ids).toContain(betaId);
      expect(ids).not.toContain(alphaId);
    });

    it("filters and sorts tenders by evaluation criteria, with unstated ones last", async () => {
      const filters = JSON.stringify([{ columnKey: "evaluationCriteria", operator: "is", value: "INDIVIDUAL" }]);
      const filtered = await request(app)
        .get("/api/v1/tenders")
        .query({ filters, pageSize: 100 })
        .set("Authorization", `Bearer ${accessToken}`);
      expect(filtered.status).toBe(200);
      const filteredIds = filtered.body.data.items.map((t: { id: string }) => t.id);
      expect(filteredIds).toContain(alphaId);
      expect(filteredIds).not.toContain(betaId);

      for (const sortDir of ["asc", "desc"]) {
        const sorted = await request(app)
          .get("/api/v1/tenders")
          .query({ sortBy: "evaluationCriteria", sortDir, pageSize: 100 })
          .set("Authorization", `Bearer ${accessToken}`);
        expect(sorted.status).toBe(200);
        const ids: string[] = sorted.body.data.items.map((t: { id: string }) => t.id);
        expect(ids.indexOf(alphaId)).toBeLessThan(ids.indexOf(betaId));
      }
    });

    it("sorts tenders by title ascending", async () => {
      const response = await request(app)
        .get("/api/v1/tenders")
        .query({ sortBy: "title", sortDir: "asc", pageSize: 100 })
        .set("Authorization", `Bearer ${accessToken}`);
      const titles: string[] = response.body.data.items.map((t: { title: string }) => t.title);
      const alphaIndex = titles.indexOf("Filter Test Alpha");
      const betaIndex = titles.indexOf("Filter Test Beta");
      expect(alphaIndex).toBeGreaterThanOrEqual(0);
      expect(betaIndex).toBeGreaterThan(alphaIndex);
    });
  });

  describe("export", () => {
    it("exports the current view as CSV", async () => {
      const response = await request(app)
        .get("/api/v1/tenders/export")
        .query({ format: "csv", scope: "view", page: 1, pageSize: 20 })
        .set("Authorization", `Bearer ${accessToken}`);
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("text/csv");
      expect(response.text).toContain("Tender #");
    });

    it("exports all matching rows as XLSX", async () => {
      const response = await request(app)
        .get("/api/v1/tenders/export")
        .query({ format: "xlsx", scope: "all" })
        .set("Authorization", `Bearer ${accessToken}`);
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("spreadsheetml");
    });
  });
});
