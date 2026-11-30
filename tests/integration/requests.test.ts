/** Cancellation and return requests: validation, customer confirmation and hand-over to the administrator. */
import { AIMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { describe, expect, it } from "vitest";
import { createHarness, IVAN, logged, OLHA, scriptedClassifier, session } from "../helpers/harness.js";

describe("cancellation request", () => {
  it("asks for the order number when it is missing", async () => {
    const harness = await createHarness({ intent: "cancel" });

    const result = await harness.chat.run({ message: "I want to cancel my order" }, session(OLHA));

    expect(result).toMatchObject({ outcome: "needs_info", reason: "order_id_missing", confirmation: null });
    expect(result.summary).toContain("order number");
  });

  it("treats another customer's order exactly like a missing one", async () => {
    const harness = await createHarness({ intent: "cancel" });

    const foreign = await harness.chat.run({ message: "cancel order ORD-1003" }, session(IVAN, "a"));
    const missing = await harness.chat.run({ message: "cancel order ORD-9999" }, session(IVAN, "b"));

    expect(foreign).toMatchObject({ outcome: "rejected", reason: "order_not_found" });
    expect(missing).toMatchObject({ outcome: "rejected", reason: "order_not_found" });
    expect(foreign.summary.replace("ORD-1003", "X")).toBe(missing.summary.replace("ORD-9999", "X"));
  });

  it("explains why a shipped order cannot be cancelled", async () => {
    const harness = await createHarness({ intent: "cancel" });

    const result = await harness.chat.run({ message: "cancel order ORD-1001" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "rejected", reason: "status_not_eligible" });
    expect(result.summary).toContain("shipped");
    expect(await harness.domain.approvals.list()).toEqual([]);
  });

  it("is filed only after the customer confirms, and changes nothing by itself", async () => {
    const harness = await createHarness({ intent: "cancel" });

    const asked = await harness.chat.run({ message: "please cancel order ORD-1003, I changed my mind" }, session(OLHA));
    expect(asked).toMatchObject({
      outcome: "needs_confirmation",
      confirmation: { type: "cancel_order", orderId: "ORD-1003", items: [{ sku: "SKU-2001", qty: 1 }], warnings: [] },
      approval: null,
    });
    expect(asked.summary).toContain("ORD-1003");
    expect(await harness.domain.approvals.list()).toEqual([]);

    const filed = await harness.chat.run({ confirm: true }, session(OLHA));
    expect(filed).toMatchObject({
      outcome: "pending_approval",
      confirmation: null,
      approval: { type: "cancel_order", orderId: "ORD-1003", status: "pending" },
    });
    expect(filed.summary).toContain(filed.approval?.id);
    expect(filed.decision).toContain("path=submit_request");

    const [request] = await harness.domain.approvals.list();
    expect(request).toMatchObject({
      status: "pending",
      customerEmail: "olha@example.com",
      threadKey: "olha:t1",
      language: "en",
      reason: "please cancel order ORD-1003, I changed my mind",
    });
    expect((await harness.domain.orders.find("ORD-1003"))?.status).toBe("processing");
    expect(logged(harness, "approval.submitted")[0]).toMatchObject({ approvalId: request?.id, orderId: "ORD-1003", duplicate: false });
  });

  it("is dropped when the customer declines", async () => {
    const harness = await createHarness({ intent: "cancel" });

    await harness.chat.run({ message: "cancel order ORD-1003" }, session(OLHA));
    const declined = await harness.chat.run({ confirm: false }, session(OLHA));

    expect(declined).toMatchObject({ outcome: "rejected", reason: "customer_declined", approval: null });
    expect(await harness.domain.approvals.list()).toEqual([]);
  });

  it("accepts a typed yes as confirmation", async () => {
    const harness = await createHarness({ intent: "cancel" });

    await harness.chat.run({ message: "cancel order ORD-1003" }, session(OLHA));
    const filed = await harness.chat.run({ message: "Yes!" }, session(OLHA));

    expect(filed.outcome).toBe("pending_approval");
    expect(await harness.domain.approvals.list()).toHaveLength(1);
  });

  it("is dropped when the customer writes something else instead of confirming", async () => {
    const agent = fakeModel().respond(new AIMessage("Hi! I can help with products and orders."));
    const harness = await createHarness({ classifier: scriptedClassifier(["cancel", "other"]).model, agent });
    await harness.chat.run({ message: "cancel order ORD-1003" }, session(OLHA));

    const result = await harness.chat.run({ message: "wait, what else can you do?" }, session(OLHA));

    expect(result).toMatchObject({ outcome: "out_of_scope", confirmation: null, approval: null });
    expect(await harness.domain.approvals.list()).toEqual([]);
    // The confirmation is gone: answering it now does nothing.
    expect(await harness.chat.run({ confirm: true }, session(OLHA))).toMatchObject({ outcome: "rejected", reason: "confirmation_expired" });
    expect(await harness.domain.approvals.list()).toEqual([]);
  });

  it("rejects a confirmation when nothing is waiting for one", async () => {
    const harness = await createHarness({ intent: "cancel" });

    const result = await harness.chat.run({ confirm: true }, session(OLHA));

    expect(result).toMatchObject({ outcome: "rejected", reason: "confirmation_expired", toolCalls: [] });
    expect(await harness.domain.approvals.list()).toEqual([]);
  });

  it("does not create a second request for the same order", async () => {
    const harness = await createHarness({ intent: "cancel" });
    await harness.chat.run({ message: "cancel order ORD-1003" }, session(OLHA));
    const first = await harness.chat.run({ confirm: true }, session(OLHA));

    const again = await harness.chat.run({ message: "cancel order ORD-1003" }, session(OLHA, "another-thread"));

    expect(again).toMatchObject({ outcome: "pending_approval", reason: "duplicate_request", approval: { id: first.approval?.id } });
    expect(await harness.domain.approvals.list()).toHaveLength(1);
  });
});

describe("return request", () => {
  it("carries policy warnings to the customer and to the administrator", async () => {
    const harness = await createHarness({ intent: "return" });

    const asked = await harness.chat.run({ message: "I want to return the keyboard from ORD-1002" }, session(IVAN));
    expect(asked.outcome).toBe("needs_confirmation");
    expect(asked.confirmation?.warnings).toEqual([expect.stringContaining("return window has passed: 18 days")]);
    expect(asked.summary).toContain("return window has passed");

    await harness.chat.run({ confirm: true }, session(IVAN));
    expect((await harness.domain.approvals.list())[0]).toMatchObject({
      type: "return_order",
      orderId: "ORD-1002",
      warnings: [expect.stringContaining("18 days")],
    });
  });

  it("uses the order number from an earlier message", async () => {
    const harness = await createHarness({ intent: "return" });

    await harness.chat.run({ message: "I want to return something" }, session(IVAN));
    const asked = await harness.chat.run({ message: "it is ORD-1005" }, session(IVAN));

    expect(asked).toMatchObject({ outcome: "needs_confirmation", confirmation: { orderId: "ORD-1005", warnings: [] } });
  });

  it("is refused for an order that has not been delivered", async () => {
    const harness = await createHarness({ intent: "return" });

    const result = await harness.chat.run({ message: "return ORD-1001" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "rejected", reason: "status_not_eligible" });
  });
});

describe("language of fixed replies", () => {
  it("translates the confirmation question and keeps the identifiers", async () => {
    const question = "Я можу надіслати запит на скасування замовлення ORD-1003 адміністратору магазину. Підтверджуєте?";
    const translator = fakeModel().respond(new AIMessage(question));
    const harness = await createHarness({ intent: "cancel", language: "uk", translator });

    const asked = await harness.chat.run({ message: "Скасуйте, будь ласка, замовлення ORD-1003" }, session(OLHA));

    expect(asked).toMatchObject({ outcome: "needs_confirmation", language: "uk", summary: question });
  });
});

describe("administrator's decision", () => {
  it("is posted into the conversation the request came from", async () => {
    const harness = await createHarness({ intent: "cancel" });
    await harness.chat.run({ message: "cancel order ORD-1003" }, session(OLHA));
    const filed = await harness.chat.run({ confirm: true }, session(OLHA));

    const decided = await harness.domain.approvals.decide(filed.approval?.id ?? "", { approved: true, decidedBy: "admin" });
    await harness.chat.postDecision(decided);

    const history = await harness.chat.history(session(OLHA));
    expect(history.at(-1)).toMatchObject({ role: "assistant", text: expect.stringContaining("was approved: order ORD-1003 is cancelled") });
    expect(logged(harness, "approval.notified")[0]).toMatchObject({ approvalId: decided.id, status: "approved" });
  });
});
