/** Delivery quote tool, shared by the product and the order agent. */
import * as z from "zod";
import { tool } from "langchain";
import { calculateDelivery, DeliveryZoneSchema } from "../../domain/delivery.js";
import type { AgentDeps } from "../deps.js";

export function createDeliveryTool(deps: Pick<AgentDeps, "catalog">) {
  return tool(
    async ({ zone, orderTotal, skus }) => {
      // Oversized items are identified from the catalog, not from what the model says.
      const bulky = (skus ?? []).some((sku) => deps.catalog.find(sku)?.bulky === true);
      return calculateDelivery({ zone, orderTotal, bulky });
    },
    {
      name: "calculate_delivery",
      description:
        "Delivery cost and time by store rules. Zones: kyiv (courier in Kyiv), ukraine (Nova Poshta / Ukrposhta), eu (EU countries), pickup (pickup point).",
      schema: z.object({
        zone: DeliveryZoneSchema.describe("Delivery zone"),
        orderTotal: z.number().nonnegative().describe("Order total in EUR"),
        skus: z.array(z.string()).optional().describe("SKUs in the order, needed to account for oversized items"),
      }),
    },
  );
}
