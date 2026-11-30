/**
 * Approval workflow for actions that change store data.
 * Customers only submit requests; an administrator decides; the action runs here, in code.
 */
import type { RecordStore } from "../storage/record-store.js";
import { newId } from "./ids.js";
import type { OrderRepository } from "./orders.js";
import type { ApprovalRequest, ApprovalStatus, ApprovalType, Order, RequestedItem, ReturnRecord } from "./types.js";

const APPROVALS = "approvals";
const RETURNS = "returns";

export type RequestDenialCode = "order_not_found" | "status_not_eligible";
export type RequestCheck = { ok: true; order: Order } | { ok: false; code: RequestDenialCode };

/** Order status each request type requires. */
const REQUIRED_STATUS: Record<ApprovalType, Order["status"]> = {
  cancel_order: "processing",
  return_order: "delivered",
};

/** Checks that the request type is possible for the order in its current state. */
export function checkRequestAllowed(type: ApprovalType, order: Order | undefined): RequestCheck {
  if (!order) return { ok: false, code: "order_not_found" };
  if (order.status !== REQUIRED_STATUS[type]) return { ok: false, code: "status_not_eligible" };
  return { ok: true, order };
}

export type ApprovalErrorCode = "not_found" | "already_decided";

export class ApprovalError extends Error {
  constructor(readonly code: ApprovalErrorCode) {
    super(code === "not_found" ? "Approval request not found" : "Approval request has already been decided");
    this.name = "ApprovalError";
  }
}

export interface SubmitInput {
  type: ApprovalType;
  orderId: string;
  customerEmail: string;
  threadKey: string;
  language: string;
  items: RequestedItem[];
  reason: string;
  warnings: string[];
}

export interface Decision {
  approved: boolean;
  decidedBy: string;
  comment?: string;
}

export interface ApprovalService {
  /** Creates a pending request, or returns the pending one that already exists for the same order and type. */
  submit(input: SubmitInput): Promise<{ request: ApprovalRequest; duplicate: boolean }>;
  get(id: string): Promise<ApprovalRequest | undefined>;
  list(filter?: { status?: ApprovalStatus; customerEmail?: string }): Promise<ApprovalRequest[]>;
  /** Records the decision once and, when approved, executes the action. */
  decide(id: string, decision: Decision): Promise<ApprovalRequest>;
}

export function createApprovalService(deps: { records: RecordStore; orders: OrderRepository; now: () => Date }): ApprovalService {
  const { records, orders, now } = deps;

  /** Re-validates the order and applies the approved change. Returns a note describing the result. */
  async function execute(request: ApprovalRequest): Promise<string> {
    const check = checkRequestAllowed(request.type, await orders.findForCustomer(request.orderId, request.customerEmail));
    if (!check.ok) throw new Error(`Order ${request.orderId} is no longer eligible (${check.code}).`);

    if (request.type === "cancel_order") {
      await orders.setStatus(request.orderId, "cancelled", `Cancelled at the customer's request (${request.id})`);
      return `Order ${request.orderId} cancelled.`;
    }

    const record: ReturnRecord = {
      id: newId("RET"),
      approvalId: request.id,
      orderId: request.orderId,
      customerEmail: request.customerEmail,
      items: request.items,
      reason: request.reason,
      createdAt: now().toISOString(),
    };
    await records.put(RETURNS, record);
    return `Return ${record.id} registered for order ${request.orderId}.`;
  }

  async function list(filter: { status?: ApprovalStatus; customerEmail?: string } = {}): Promise<ApprovalRequest[]> {
    const all = await records.list<ApprovalRequest>(APPROVALS);
    return all
      .filter((request) => !filter.status || request.status === filter.status)
      .filter((request) => !filter.customerEmail || request.customerEmail.toLowerCase() === filter.customerEmail.toLowerCase())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  return {
    list,
    get: (id) => records.get<ApprovalRequest>(APPROVALS, id.trim().toUpperCase()),

    async submit(input) {
      const pending = await list({ status: "pending", customerEmail: input.customerEmail });
      const existing = pending.find((request) => request.orderId === input.orderId && request.type === input.type);
      if (existing) return { request: existing, duplicate: true };

      const request: ApprovalRequest = { id: newId("APR"), status: "pending", createdAt: now().toISOString(), ...input };
      await records.put(APPROVALS, request);
      return { request, duplicate: false };
    },

    async decide(id, decision) {
      const key = id.trim().toUpperCase();
      // The status check and the change happen in one store operation, so a request is decided at most once.
      const decided = await records.update<ApprovalRequest>(APPROVALS, key, (current) => {
        if (current.status !== "pending") throw new ApprovalError("already_decided");
        return {
          ...current,
          status: decision.approved ? "approved" : "rejected",
          decidedAt: now().toISOString(),
          decidedBy: decision.decidedBy,
          ...(decision.comment ? { comment: decision.comment } : {}),
        };
      });
      if (!decided) throw new ApprovalError("not_found");
      if (!decision.approved) return decided;

      let outcome: Pick<ApprovalRequest, "status" | "resultNote">;
      try {
        outcome = { status: "approved", resultNote: await execute(decided) };
      } catch (error) {
        outcome = { status: "failed", resultNote: error instanceof Error ? error.message : String(error) };
      }
      return (await records.update<ApprovalRequest>(APPROVALS, key, (current) => ({ ...current, ...outcome }))) ?? decided;
    },
  };
}
