/** Delivery cost and time rules. Mirrors the "Delivery" section of the knowledge base. */
import * as z from "zod";

export const DeliveryZoneSchema = z.enum(["kyiv", "ukraine", "eu", "pickup"]);
export type DeliveryZone = z.infer<typeof DeliveryZoneSchema>;

export interface DeliveryQuote {
  method: string;
  days: string;
  cost: number;
  currency: "EUR";
  note?: string;
}

/** Quotes delivery for a zone and order total. Oversized items always go by courier. */
export function calculateDelivery(input: { zone: DeliveryZone; orderTotal: number; bulky?: boolean }): DeliveryQuote {
  const { zone, orderTotal, bulky = false } = input;
  if (bulky) {
    return {
      method: "Courier (oversized item)",
      days: "3-5 business days",
      cost: 9,
      currency: "EUR",
      note: "Oversized items are delivered by courier only.",
    };
  }
  switch (zone) {
    case "pickup":
      return {
        method: "Pickup point",
        days: "1-2 business days",
        cost: 0,
        currency: "EUR",
        note: "The order is kept at the pickup point for 5 days.",
      };
    case "kyiv":
      return { method: "Courier in Kyiv", days: "1-2 business days", cost: orderTotal >= 100 ? 0 : 3, currency: "EUR" };
    case "ukraine":
      return { method: "Nova Poshta / Ukrposhta", days: "2-4 business days", cost: orderTotal >= 150 ? 0 : 4, currency: "EUR" };
    case "eu":
      return { method: "Delivery to the EU", days: "5-10 business days", cost: orderTotal >= 300 ? 0 : 15, currency: "EUR" };
  }
}
