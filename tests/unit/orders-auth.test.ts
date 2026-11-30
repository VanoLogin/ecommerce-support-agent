import { describe, expect, it } from "vitest";
import { settings } from "../../src/config/settings.js";
import { hashPassword, loadUserDirectory, verifyPassword } from "../../src/domain/customers.js";
import { createOrderRepository } from "../../src/domain/orders.js";
import { createMemoryStore } from "../../src/storage/record-store.js";

const NOW = new Date("2026-11-30T12:00:00Z");

describe("order repository", () => {
  const orders = createOrderRepository({ seedFile: settings.paths.orders, records: createMemoryStore(), now: () => NOW });

  it("dates the seed orders relative to the current day", async () => {
    const delivered = await orders.find("ORD-1002");
    expect(delivered).toMatchObject({ createdAt: "2026-11-09", shipping: { deliveredAt: "2026-11-12", estimatedDelivery: null } });
    const shipped = await orders.find("ord-1001");
    expect(shipped).toMatchObject({ status: "shipped", shipping: { estimatedDelivery: "2026-12-02", deliveredAt: null } });
  });

  it("hides orders that belong to another customer", async () => {
    expect(await orders.findForCustomer("ORD-1003", "olha@example.com")).toMatchObject({ id: "ORD-1003" });
    expect(await orders.findForCustomer("ORD-1003", "ivan@example.com")).toBeUndefined();
    expect((await orders.listForCustomer("IVAN@example.com")).map((order) => order.id)).toEqual(["ORD-1001", "ORD-1002", "ORD-1005"]);
  });

  it("stores status changes without touching the seed file", async () => {
    const own = createOrderRepository({ seedFile: settings.paths.orders, records: createMemoryStore(), now: () => NOW });
    expect(await own.setStatus("ORD-1003", "cancelled", "test")).toMatchObject({ status: "cancelled", cancelReason: "test" });
    expect((await own.find("ORD-1003"))?.status).toBe("cancelled");
    expect((await orders.find("ORD-1003"))?.status).toBe("processing");
    expect(await own.setStatus("ORD-9999", "cancelled")).toBeUndefined();
  });
});

describe("passwords", () => {
  it("verifies a password against its hash", () => {
    const hash = hashPassword("s3cret");
    expect(hash).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/);
    expect(verifyPassword("s3cret", hash)).toBe(true);
    expect(verifyPassword("S3cret", hash)).toBe(false);
    expect(verifyPassword("s3cret", "plain:abc")).toBe(false);
  });

  it("salts every hash", () => {
    expect(hashPassword("same")).not.toBe(hashPassword("same"));
  });
});

describe("user directory", () => {
  const users = loadUserDirectory(settings.paths.customers);

  it("authenticates the demo accounts and never exposes the hash", () => {
    const ivan = users.authenticate("Ivan@Example.com", "ivan123");
    expect(ivan).toEqual({ id: "ivan", name: "Ivan Kovalenko", email: "ivan@example.com", role: "customer" });
    expect(users.authenticate("admin@login-net.example", "admin123")).toMatchObject({ role: "admin" });
  });

  it("rejects a wrong password and an unknown e-mail", () => {
    expect(users.authenticate("ivan@example.com", "olha123")).toBeUndefined();
    expect(users.authenticate("nobody@example.com", "ivan123")).toBeUndefined();
  });
});
