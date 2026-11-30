import { AIMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { describe, expect, it } from "vitest";
import { localize, protectedTokens } from "../../src/agent/localize.js";

const ENGLISH = "Your cancellation request APR-4F9A1C for order ORD-1003 has been sent to the store administrator.";

describe("protectedTokens", () => {
  it("finds identifiers and e-mail addresses", () => {
    expect(protectedTokens("Order ORD-1003, request APR-4F9A1C, SKU-3001, write to support@login-net.example. ORD-1003 again.")).toEqual([
      "ORD-1003",
      "APR-4F9A1C",
      "SKU-3001",
      "support@login-net.example",
    ]);
  });
});

describe("localize", () => {
  it("does not call the model for English", async () => {
    const model = fakeModel();
    expect(await localize(model, ENGLISH, "en")).toBe(ENGLISH);
    expect(model.callCount).toBe(0);
  });

  it("uses the translation when every identifier survived", async () => {
    const translation = "Ваш запит на скасування APR-4F9A1C для замовлення ORD-1003 передано адміністратору магазину.";
    const model = fakeModel().respond(new AIMessage(translation));
    expect(await localize(model, ENGLISH, "uk")).toBe(translation);
    expect(model.calls[0]?.messages[0]?.text).toContain('"uk"');
  });

  it("falls back to English when the translation lost an identifier", async () => {
    const model = fakeModel().respond(new AIMessage("Ваш запит для замовлення ORD-1003 передано адміністратору."));
    expect(await localize(model, ENGLISH, "uk")).toBe(ENGLISH);
  });

  it("falls back to English when the model fails or returns nothing", async () => {
    expect(await localize(fakeModel().alwaysThrow(new Error("503")), ENGLISH, "uk")).toBe(ENGLISH);
    expect(await localize(fakeModel().respond(new AIMessage("  ")), ENGLISH, "uk")).toBe(ENGLISH);
  });
});
