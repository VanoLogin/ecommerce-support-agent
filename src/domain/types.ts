/** Domain types shared by the store logic, the agent and the API. */

export type Role = "customer" | "admin";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export type ReturnPolicy = "standard" | "unopened_only";

export interface Product {
  id: string;
  name: string;
  category: string;
  brand: string;
  price: number;
  currency: string;
  stock: number;
  rating: number;
  tags: string[];
  description: string;
  specs: Record<string, string | number>;
  /** Oversized item: courier delivery only. */
  bulky: boolean;
  returnPolicy: ReturnPolicy;
}

export type OrderStatus = "processing" | "shipped" | "delivered" | "cancelled";

export interface OrderItem {
  sku: string;
  name: string;
  qty: number;
  price: number;
}

export interface Order {
  id: string;
  customerEmail: string;
  status: OrderStatus;
  createdAt: string;
  items: OrderItem[];
  total: number;
  currency: string;
  shipping: {
    method: "courier" | "pickup";
    address: string;
    tracking: string | null;
    carrier: string | null;
    estimatedDelivery: string | null;
    deliveredAt: string | null;
  };
  cancelReason?: string;
}

export type ApprovalType = "cancel_order" | "return_order";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "failed";

export interface RequestedItem {
  sku: string;
  name: string;
  qty: number;
}

/** A customer request that changes store data and therefore needs an administrator's decision. */
export interface ApprovalRequest {
  id: string;
  type: ApprovalType;
  status: ApprovalStatus;
  orderId: string;
  customerEmail: string;
  /** Conversation the request came from; used to post the decision back. */
  threadKey: string;
  /** Language of the customer (ISO 639-1). */
  language: string;
  items: RequestedItem[];
  reason: string;
  warnings: string[];
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  comment?: string;
  /** What happened when the approved action was executed. */
  resultNote?: string;
}

export interface Ticket {
  id: string;
  threadKey: string;
  customerEmail: string | null;
  reason: string;
  transcript: { role: string; text: string }[];
  createdAt: string;
}

export interface ReturnRecord {
  id: string;
  approvalId: string;
  orderId: string;
  customerEmail: string;
  items: RequestedItem[];
  reason: string;
  createdAt: string;
}
