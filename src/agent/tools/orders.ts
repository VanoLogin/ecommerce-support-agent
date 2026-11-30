/**
 * Read-only order tools for the order agent.
 * The model supplies the order number; the customer's identity always comes from the request context,
 * so a tool can never return another customer's data.
 */
import * as z from "zod";
import { tool, type ToolRuntime } from "langchain";
import { calculateDelivery, DeliveryZoneSchema } from "../../domain/delivery.js";
import type { Order } from "../../domain/types.js";
import type { AgentDeps } from "../deps.js";
import type { ContextSchema } from "../state.js";

type Runtime = ToolRuntime<unknown, typeof ContextSchema>;

const SIGN_IN_REQUIRED = "The customer is not signed in. Ask them to sign in first.";

function describeOrder(order: Order) {
  return {
    id: order.id,
    status: order.status,
    createdAt: order.createdAt,
    items: order.items.map((item) => `${item.name} x ${item.qty}`),
    total: `${order.total} ${order.currency}`,
    shipping: order.shipping,
    ...(order.cancelReason ? { cancelReason: order.cancelReason } : {}),
  };
}

export function createOrderTools(deps: Pick<AgentDeps, "orders" | "approvals" | "catalog">) {
  const getOrderStatus = tool(
    async ({ orderId }, runtime: Runtime) => {
      const email = runtime.context?.customerEmail;
      if (!email) return SIGN_IN_REQUIRED;
      const order = await deps.orders.findForCustomer(orderId, email);
      return order ? describeOrder(order) : `Order ${orderId} was not found among this customer's orders.`;
    },
    {
      name: "get_order_status",
      description: "Status of one of the signed-in customer's orders: items, total, shipping, tracking number, expected delivery date.",
      schema: z.object({ orderId: z.string().describe("Order number, e.g. ORD-1001") }),
    },
  );

  const listMyOrders = tool(
    async (_input, runtime: Runtime) => {
      const email = runtime.context?.customerEmail;
      if (!email) return SIGN_IN_REQUIRED;
      const orders = await deps.orders.listForCustomer(email);
      if (orders.length === 0) return "This customer has no orders.";
      return orders.map((order) => ({
        id: order.id,
        status: order.status,
        createdAt: order.createdAt,
        total: `${order.total} ${order.currency}`,
      }));
    },
    {
      name: "list_my_orders",
      description: "Lists the signed-in customer's orders with their statuses. Use when the customer does not give an order number.",
      schema: z.object({}),
    },
  );

  const deliveryQuote = tool(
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

  const getMyRequests = tool(
    async (_input, runtime: Runtime) => {
      const email = runtime.context?.customerEmail;
      if (!email) return SIGN_IN_REQUIRED;
      const requests = await deps.approvals.list({ customerEmail: email });
      if (requests.length === 0) return "This customer has no cancellation or return requests.";
      return requests.map((request) => ({
        id: request.id,
        type: request.type,
        orderId: request.orderId,
        status: request.status,
        createdAt: request.createdAt,
        ...(request.comment ? { administratorComment: request.comment } : {}),
      }));
    },
    {
      name: "get_my_requests",
      description: "Lists the signed-in customer's cancellation and return requests with the administrator's decisions.",
      schema: z.object({}),
    },
  );

  return [getOrderStatus, listMyOrders, deliveryQuote, getMyRequests];
}
