/**
 * Cancellation and return requests. No model decides anything here:
 * code validates the order, the customer confirms, and the request goes to an administrator.
 */
import { isHumanMessage, type BaseMessage } from "@langchain/core/messages";
import { interrupt } from "@langchain/langgraph";
import { settings } from "../../config/settings.js";
import { checkRequestAllowed } from "../../domain/approvals.js";
import { checkReturnEligibility } from "../../domain/returns.js";
import type { ApprovalRequest, ApprovalType } from "../../domain/types.js";
import type { AgentDeps } from "../deps.js";
import { withEscalation } from "../errors.js";
import { lastHumanText, threadKeyOf } from "../history.js";
import { say } from "../localize.js";
import { replies } from "../replies.js";
import type { AgentNode, ApprovalRef, RequestDraft } from "../state.js";

const ORDER_ID = /\bORD-\d{4,}\b/i;

/** Payload shown to the customer when the graph pauses for confirmation. */
export interface ConfirmationRequest {
  kind: "confirm_request";
  draft: RequestDraft;
}

export interface ConfirmationDecision {
  confirmed: boolean;
}

/** Most recent order number mentioned by the customer. */
export function findOrderId(messages: BaseMessage[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || !isHumanMessage(message)) continue;
    const match = ORDER_ID.exec(message.text);
    if (match) return match[0].toUpperCase();
  }
  return undefined;
}

const toRef = (request: ApprovalRequest): ApprovalRef => ({
  id: request.id,
  type: request.type,
  orderId: request.orderId,
  status: request.status,
});

/** Validates the request and, if it is possible, asks the customer to confirm it. */
export function createPrepareRequestNode(deps: AgentDeps): AgentNode {
  const { translator } = deps.models;

  return withEscalation("prepare_request", deps, async (state, config) => {
    const type: ApprovalType = state.intent === "cancel" ? "cancel_order" : "return_order";
    const email = config.context?.customerEmail;
    if (!email) {
      return { ...(await say(translator, state, config, replies.signInRequired())), outcome: "rejected", reason: "sign_in_required" };
    }

    const orderId = findOrderId(state.messages);
    if (!orderId) {
      return { ...(await say(translator, state, config, replies.orderIdMissing(type))), outcome: "needs_info", reason: "order_id_missing" };
    }

    // Looking up by customer means someone else's order is indistinguishable from a missing one.
    const order = await deps.orders.findForCustomer(orderId, email);
    const check = checkRequestAllowed(type, order);
    if (!check.ok) {
      const text = order ? replies.notEligible(type, order) : replies.orderNotFound(orderId);
      return { ...(await say(translator, state, config, text)), outcome: "rejected", reason: check.code };
    }

    const pending = await deps.approvals.list({ status: "pending", customerEmail: email });
    const existing = pending.find((request) => request.orderId === check.order.id && request.type === type);
    if (existing) {
      return {
        ...(await say(translator, state, config, replies.requestAlreadyPending(existing))),
        outcome: "pending_approval",
        reason: "duplicate_request",
        approval: toRef(existing),
      };
    }

    const draft: RequestDraft = {
      type,
      orderId: check.order.id,
      items: check.order.items.map(({ sku, name, qty }) => ({ sku, name, qty })),
      reason: lastHumanText(state.messages),
      warnings: type === "return_order" ? checkReturnEligibility(check.order, deps.catalog, deps.now(), settings.returns.windowDays) : [],
    };
    return { ...(await say(translator, state, config, replies.confirmRequest(draft, check.order))), draft, outcome: "needs_confirmation" };
  });
}

/** Pauses until the customer confirms, then files the request for an administrator. */
export function createSubmitRequestNode(deps: AgentDeps): AgentNode {
  const { translator } = deps.models;

  return withEscalation("submit_request", deps, async (state, config) => {
    const draft = state.draft;
    const email = config.context?.customerEmail;
    if (!draft || !email) return {};

    // The node restarts from the top when the customer answers, so nothing with side effects runs before this line.
    const decision = interrupt<ConfirmationRequest, ConfirmationDecision>({ kind: "confirm_request", draft });
    if (!decision?.confirmed) {
      return {
        ...(await say(translator, state, config, replies.requestNotSubmitted())),
        outcome: "rejected",
        reason: "customer_declined",
        draft: null,
      };
    }

    const { request, duplicate } = await deps.approvals.submit({
      ...draft,
      customerEmail: email,
      threadKey: threadKeyOf(config),
      language: state.language,
    });
    deps.logger.info("approval.submitted", {
      traceId: config.context?.traceId,
      approvalId: request.id,
      type: request.type,
      orderId: request.orderId,
      duplicate,
    });

    const text = duplicate ? replies.requestAlreadyPending(request) : replies.requestSubmitted(request);
    return {
      ...(await say(translator, state, config, text)),
      outcome: "pending_approval",
      reason: duplicate ? "duplicate_request" : null,
      approval: toRef(request),
      draft: null,
    };
  });
}
