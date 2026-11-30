import { describe, expect, it } from "vitest";
import { settings } from "../../src/config/settings.js";
import { loadCatalog } from "../../src/domain/catalog.js";
import { calculateDelivery } from "../../src/domain/delivery.js";
import { checkReturnEligibility } from "../../src/domain/returns.js";
import type { Order } from "../../src/domain/types.js";

const NOW = new Date("2026-11-30T12:00:00Z");
const catalog = loadCatalog(settings.paths.products);

function deliveredOrder(sku: string, name: string, deliveredAt: string | null): Order {
  return {
    id: "ORD-TEST",
    customerEmail: "a@example.com",
    status: "delivered",
    createdAt: "2026-11-01",
    items: [{ sku, name, qty: 1, price: 100 }],
    total: 100,
    currency: "EUR",
    shipping: { method: "courier", address: "x", tracking: null, carrier: null, estimatedDelivery: null, deliveredAt },
  };
}

describe("calculateDelivery", () => {
  it("applies the free-delivery thresholds of each zone", () => {
    expect(calculateDelivery({ zone: "kyiv", orderTotal: 50 })).toMatchObject({ cost: 3 });
    expect(calculateDelivery({ zone: "kyiv", orderTotal: 100 })).toMatchObject({ cost: 0 });
    expect(calculateDelivery({ zone: "ukraine", orderTotal: 149 })).toMatchObject({ cost: 4 });
    expect(calculateDelivery({ zone: "ukraine", orderTotal: 150 })).toMatchObject({ cost: 0 });
    expect(calculateDelivery({ zone: "eu", orderTotal: 299 })).toMatchObject({ cost: 15, days: "5-10 business days" });
    expect(calculateDelivery({ zone: "eu", orderTotal: 300 })).toMatchObject({ cost: 0 });
    expect(calculateDelivery({ zone: "pickup", orderTotal: 10 })).toMatchObject({ cost: 0 });
  });

  it("sends oversized items by courier regardless of zone and total", () => {
    expect(calculateDelivery({ zone: "pickup", orderTotal: 1000, bulky: true })).toMatchObject({ cost: 9, days: "3-5 business days" });
  });
});

describe("checkReturnEligibility", () => {
  const windowDays = settings.returns.windowDays;

  it("has no warnings inside the return window", () => {
    expect(checkReturnEligibility(deliveredOrder("SKU-8001", "KeyCraft 75 Keyboard", "2026-11-27"), catalog, NOW, windowDays)).toEqual([]);
  });

  it("warns when the return window has passed", () => {
    const warnings = checkReturnEligibility(deliveredOrder("SKU-8001", "KeyCraft 75 Keyboard", "2026-11-01"), catalog, NOW, windowDays);
    expect(warnings).toEqual([expect.stringContaining("return window has passed")]);
  });

  it("warns about in-ear headphones, using the product's return policy", () => {
    const warnings = checkReturnEligibility(deliveredOrder("SKU-3002", "SilentWave Buds", "2026-11-27"), catalog, NOW, windowDays);
    expect(warnings).toEqual([expect.stringContaining("only be returned unopened")]);
  });

  it("warns when the delivery date is unknown", () => {
    expect(checkReturnEligibility(deliveredOrder("SKU-8001", "KeyCraft 75 Keyboard", null), catalog, NOW, windowDays)).toEqual([
      "Delivery date is not recorded.",
    ]);
  });
});

describe("catalog", () => {
  it("marks oversized products explicitly", () => {
    const bulky = catalog
      .all()
      .filter((product) => product.bulky)
      .map((product) => product.id);
    expect(bulky.sort()).toEqual(["SKU-4001", "SKU-5002", "SKU-7001"]);
  });

  it("finds products by SKU regardless of case", () => {
    expect(catalog.find(" sku-3001 ")?.name).toContain("SilentWave 700");
    expect(catalog.find("SKU-0000")).toBeUndefined();
  });
});
