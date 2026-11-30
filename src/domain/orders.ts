/** Order repository: read-only seed data plus status changes kept in the record store. */
import { readFileSync } from "node:fs";
import * as z from "zod";
import type { RecordStore } from "../storage/record-store.js";
import type { Order, OrderStatus } from "./types.js";

const UPDATES = "order-updates";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Seed orders use day offsets so the sample data stays current whenever the app is started. */
const SeedOrderSchema = z.object({
  id: z.string(),
  customerEmail: z.email(),
  status: z.enum(["processing", "shipped", "delivered", "cancelled"]),
  createdDaysAgo: z.number().int().nonnegative(),
  items: z.array(z.object({ sku: z.string(), name: z.string(), qty: z.number().int().positive(), price: z.number() })),
  total: z.number(),
  currency: z.string(),
  shipping: z.object({
    method: z.enum(["courier", "pickup"]),
    address: z.string(),
    tracking: z.string().nullable(),
    carrier: z.string().nullable(),
    estimatedInDays: z.number().int().optional(),
    deliveredDaysAgo: z.number().int().nonnegative().optional(),
  }),
  cancelReason: z.string().optional(),
});

type SeedOrder = z.infer<typeof SeedOrderSchema>;

interface OrderUpdate {
  id: string;
  status: OrderStatus;
  note?: string;
  updatedAt: string;
}

export interface OrderRepository {
  find(orderId: string): Promise<Order | undefined>;
  /** Returns the order only when it belongs to the given customer. */
  findForCustomer(orderId: string, customerEmail: string): Promise<Order | undefined>;
  listForCustomer(customerEmail: string): Promise<Order[]>;
  setStatus(orderId: string, status: OrderStatus, note?: string): Promise<Order | undefined>;
}

function isoDate(base: Date, offsetDays: number): string {
  return new Date(base.getTime() + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** Turns day offsets into calendar dates relative to `base`. */
function materialize(seed: SeedOrder, base: Date): Order {
  const { estimatedInDays, deliveredDaysAgo, ...shipping } = seed.shipping;
  return {
    id: seed.id,
    customerEmail: seed.customerEmail,
    status: seed.status,
    createdAt: isoDate(base, -seed.createdDaysAgo),
    items: seed.items,
    total: seed.total,
    currency: seed.currency,
    shipping: {
      ...shipping,
      estimatedDelivery: estimatedInDays === undefined ? null : isoDate(base, estimatedInDays),
      deliveredAt: deliveredDaysAgo === undefined ? null : isoDate(base, -deliveredDaysAgo),
    },
    ...(seed.cancelReason ? { cancelReason: seed.cancelReason } : {}),
  };
}

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function createOrderRepository(options: { seedFile: string; records: RecordStore; now: () => Date }): OrderRepository {
  const seeds = z.array(SeedOrderSchema).parse(JSON.parse(readFileSync(options.seedFile, "utf8")));
  const base = options.now();
  const orders = new Map(seeds.map((seed) => [seed.id.toUpperCase(), materialize(seed, base)]));

  async function withUpdates(order: Order): Promise<Order> {
    const update = await options.records.get<OrderUpdate>(UPDATES, order.id);
    if (!update) return order;
    return { ...order, status: update.status, ...(update.note ? { cancelReason: update.note } : {}) };
  }

  async function find(orderId: string): Promise<Order | undefined> {
    const order = orders.get(orderId.trim().toUpperCase());
    return order ? withUpdates(order) : undefined;
  }

  return {
    find,
    async findForCustomer(orderId, customerEmail) {
      const order = await find(orderId);
      return order && sameEmail(order.customerEmail, customerEmail) ? order : undefined;
    },
    async listForCustomer(customerEmail) {
      const own = [...orders.values()].filter((order) => sameEmail(order.customerEmail, customerEmail));
      return Promise.all(own.map(withUpdates));
    },
    async setStatus(orderId, status, note) {
      const order = orders.get(orderId.trim().toUpperCase());
      if (!order) return undefined;
      await options.records.put<OrderUpdate>(UPDATES, { id: order.id, status, note, updatedAt: options.now().toISOString() });
      return withUpdates(order);
    },
  };
}
