import { beforeEach, describe, expect, it } from "vitest";
import { ApprovalError, checkRequestAllowed, type SubmitInput } from "../../src/domain/approvals.js";
import type { ReturnRecord } from "../../src/domain/types.js";
import { createDomain, type Domain } from "../../src/runtime.js";
import { createMemoryStore, type RecordStore } from "../../src/storage/record-store.js";

const NOW = new Date("2026-11-30T12:00:00Z");

const cancelOlha: SubmitInput = {
  type: "cancel_order",
  orderId: "ORD-1003",
  customerEmail: "olha@example.com",
  threadKey: "olha:t1",
  language: "en",
  items: [{ sku: "SKU-2001", name: "AeroBook 14 Laptop", qty: 1 }],
  reason: "changed my mind",
  warnings: [],
};

const returnIvan: SubmitInput = {
  type: "return_order",
  orderId: "ORD-1005",
  customerEmail: "ivan@example.com",
  threadKey: "ivan:t1",
  language: "en",
  items: [{ sku: "SKU-4004", name: "CleanBot S2 Robot Vacuum", qty: 1 }],
  reason: "too loud",
  warnings: [],
};

let records: RecordStore;
let domain: Domain;

beforeEach(() => {
  records = createMemoryStore();
  domain = createDomain(records, () => NOW);
});

describe("checkRequestAllowed", () => {
  it("allows cancellation only while the order is processing", async () => {
    expect(checkRequestAllowed("cancel_order", await domain.orders.find("ORD-1003"))).toMatchObject({ ok: true });
    expect(checkRequestAllowed("cancel_order", await domain.orders.find("ORD-1001"))).toEqual({ ok: false, code: "status_not_eligible" });
  });

  it("allows a return only for a delivered order", async () => {
    expect(checkRequestAllowed("return_order", await domain.orders.find("ORD-1005"))).toMatchObject({ ok: true });
    expect(checkRequestAllowed("return_order", await domain.orders.find("ORD-1003"))).toEqual({ ok: false, code: "status_not_eligible" });
  });

  it("reports a missing order", () => {
    expect(checkRequestAllowed("cancel_order", undefined)).toEqual({ ok: false, code: "order_not_found" });
  });
});

describe("approval service", () => {
  it("creates a pending request and changes nothing until it is decided", async () => {
    const { request, duplicate } = await domain.approvals.submit(cancelOlha);
    expect(duplicate).toBe(false);
    expect(request).toMatchObject({ id: expect.stringMatching(/^APR-[0-9A-F]{6}$/), status: "pending", orderId: "ORD-1003" });
    expect((await domain.orders.find("ORD-1003"))?.status).toBe("processing");
  });

  it("returns the existing pending request instead of creating a duplicate", async () => {
    const first = await domain.approvals.submit(cancelOlha);
    const second = await domain.approvals.submit(cancelOlha);
    expect(second).toMatchObject({ duplicate: true, request: { id: first.request.id } });
    expect(await domain.approvals.list()).toHaveLength(1);
  });

  it("cancels the order when the administrator approves", async () => {
    const { request } = await domain.approvals.submit(cancelOlha);
    const decided = await domain.approvals.decide(request.id, { approved: true, decidedBy: "admin" });
    expect(decided).toMatchObject({ status: "approved", decidedBy: "admin", resultNote: "Order ORD-1003 cancelled." });
    expect(await domain.orders.find("ORD-1003")).toMatchObject({ status: "cancelled", cancelReason: expect.stringContaining(request.id) });
  });

  it("registers a return when the administrator approves", async () => {
    const { request } = await domain.approvals.submit(returnIvan);
    const decided = await domain.approvals.decide(request.id, { approved: true, decidedBy: "admin" });
    expect(decided.status).toBe("approved");
    const returns = await records.list<ReturnRecord>("returns");
    expect(returns).toEqual([expect.objectContaining({ id: expect.stringMatching(/^RET-/), approvalId: request.id, orderId: "ORD-1005" })]);
  });

  it("leaves the order untouched when the administrator rejects", async () => {
    const { request } = await domain.approvals.submit(cancelOlha);
    const decided = await domain.approvals.decide(request.id, { approved: false, decidedBy: "admin", comment: "already packed" });
    expect(decided).toMatchObject({ status: "rejected", comment: "already packed" });
    expect((await domain.orders.find("ORD-1003"))?.status).toBe("processing");
  });

  it("can be decided only once", async () => {
    const { request } = await domain.approvals.submit(cancelOlha);
    await domain.approvals.decide(request.id, { approved: false, decidedBy: "admin" });
    await expect(domain.approvals.decide(request.id, { approved: true, decidedBy: "admin" })).rejects.toMatchObject({
      code: "already_decided",
    });
    expect((await domain.orders.find("ORD-1003"))?.status).toBe("processing");
  });

  it("lets exactly one of two simultaneous decisions through", async () => {
    const { request } = await domain.approvals.submit(cancelOlha);
    const results = await Promise.allSettled([
      domain.approvals.decide(request.id, { approved: true, decidedBy: "admin-a" }),
      domain.approvals.decide(request.id, { approved: false, decidedBy: "admin-b" }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  });

  it("re-validates the order at execution time and marks the request failed if it changed", async () => {
    const { request } = await domain.approvals.submit(cancelOlha);
    await domain.orders.setStatus("ORD-1003", "shipped");
    const decided = await domain.approvals.decide(request.id, { approved: true, decidedBy: "admin" });
    expect(decided).toMatchObject({ status: "failed", resultNote: expect.stringContaining("no longer eligible") });
    expect((await domain.orders.find("ORD-1003"))?.status).toBe("shipped");
  });

  it("rejects decisions on unknown requests", async () => {
    await expect(domain.approvals.decide("APR-000000", { approved: true, decidedBy: "admin" })).rejects.toBeInstanceOf(ApprovalError);
    await expect(domain.approvals.decide("APR-000000", { approved: true, decidedBy: "admin" })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("filters by status and customer", async () => {
    await domain.approvals.submit(cancelOlha);
    await domain.approvals.submit(returnIvan);
    expect(await domain.approvals.list({ customerEmail: "OLHA@example.com" })).toHaveLength(1);
    expect(await domain.approvals.list({ status: "approved" })).toHaveLength(0);
  });
});
