/** Fixed customer-facing replies (English). They are translated on the way out, see localize.ts. */
import { settings } from "../config/settings.js";
import type { ApprovalRequest, ApprovalType, Order } from "../domain/types.js";
import type { RequestDraft } from "./state.js";

const { name: shop, supportEmail, supportHours } = settings.shop;

const ACTION: Record<ApprovalType, string> = {
  cancel_order: "cancellation",
  return_order: "return",
};

const describeItems = (items: { name: string; qty: number }[]) => items.map((item) => `${item.name} x ${item.qty}`).join(", ");

export const replies = {
  refusal: () =>
    `I can't help with that request. I can help you choose products, check your orders, and explain delivery, returns and warranty at ${shop}.`,

  messageTooLong: (maxChars: number) => `Your message is too long. Please keep it under ${maxChars} characters.`,

  signInRequired: () => "Please sign in so I can find your orders.",

  orderIdMissing: (type: ApprovalType) =>
    `Please tell me the order number (for example, ORD-1002) and I will prepare the ${ACTION[type]} request.`,

  orderNotFound: (orderId: string) => `I couldn't find order ${orderId} among your orders. Please check the number.`,

  notEligible: (type: ApprovalType, order: Order) =>
    type === "cancel_order"
      ? `Order ${order.id} can no longer be cancelled because its status is "${order.status}". Only orders that are still being processed can be cancelled. Once it is delivered you can request a return.`
      : `A return can only be requested for a delivered order, and order ${order.id} currently has the status "${order.status}".`,

  confirmRequest: (draft: RequestDraft, order: Order) => {
    const notes = draft.warnings.length > 0 ? ` Please note: ${draft.warnings.join(" ")}` : "";
    return (
      `I can send a ${ACTION[draft.type]} request for order ${order.id} (${describeItems(order.items)}, ${order.total} ${order.currency}) ` +
      `to the store administrator for approval.${notes} Do you confirm?`
    );
  },

  requestSubmitted: (request: ApprovalRequest) =>
    `Your ${ACTION[request.type]} request ${request.id} for order ${request.orderId} has been sent to the store administrator. ` +
    "The decision will appear in this chat.",

  requestAlreadyPending: (request: ApprovalRequest) =>
    `A ${ACTION[request.type]} request for order ${request.orderId} is already waiting for the store administrator's decision (${request.id}).`,

  requestNotSubmitted: () => "Okay, I have not submitted the request. Let me know if you need anything else.",

  confirmationExpired: () => "That confirmation is no longer active. Please tell me again what you would like to do.",

  escalated: (ticketId: string, technicalProblem: boolean) =>
    `${technicalProblem ? "Sorry, I ran into a technical problem. " : ""}I have passed your question to a human operator, reference ${ticketId}. ` +
    `An operator will contact you within one business day (chat ${supportHours}, ${supportEmail}).`,

  unavailable: () => "The assistant is temporarily unavailable. Please try again later.",

  decisionApproved: (request: ApprovalRequest) =>
    request.type === "cancel_order"
      ? `Your cancellation request ${request.id} was approved: order ${request.orderId} is cancelled. The refund will reach your card within 3-5 business days.`
      : `Your return request ${request.id} for order ${request.orderId} was approved. We will email you a confirmation and a prepaid return label; the refund follows within 5-7 business days after the item reaches our warehouse.`,

  decisionRejected: (request: ApprovalRequest) =>
    `Your ${ACTION[request.type]} request ${request.id} for order ${request.orderId} was declined by the store administrator.` +
    (request.comment ? ` Comment: ${request.comment}` : "") +
    " If you disagree, I can pass the case to a human operator.",

  decisionFailed: (request: ApprovalRequest) =>
    `Your ${ACTION[request.type]} request ${request.id} was approved, but it could not be completed because the order has changed in the meantime. ` +
    `Please contact support at ${supportEmail}.`,
};
