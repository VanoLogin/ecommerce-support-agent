/** Return policy checks. Warnings inform the administrator; they do not block a request. */
import type { Catalog } from "./catalog.js";
import type { Order } from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Lists the reasons a return of this order may be declined. */
export function checkReturnEligibility(order: Order, catalog: Catalog, now: Date, windowDays: number): string[] {
  const warnings: string[] = [];

  const deliveredAt = order.shipping.deliveredAt;
  if (!deliveredAt) {
    warnings.push("Delivery date is not recorded.");
  } else {
    const daysSince = Math.floor((now.getTime() - new Date(deliveredAt).getTime()) / DAY_MS);
    if (daysSince > windowDays) {
      warnings.push(`The ${windowDays}-day return window has passed: ${daysSince} days since delivery.`);
    }
  }

  for (const item of order.items) {
    if (catalog.find(item.sku)?.returnPolicy === "unopened_only") {
      warnings.push(`${item.name}: in-ear headphones can only be returned unopened.`);
    }
  }

  return warnings;
}
