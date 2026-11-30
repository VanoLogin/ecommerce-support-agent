/** Hands the conversation to a human operator by opening a ticket with the recent dialog. */
import type { AgentDeps } from "../deps.js";
import { threadKeyOf, transcript } from "../history.js";
import { say } from "../localize.js";
import { replies } from "../replies.js";
import type { AgentNode } from "../state.js";

export function createEscalateNode(deps: Pick<AgentDeps, "tickets" | "models" | "logger">): AgentNode {
  return async (state, config) => {
    const technicalProblem = state.escalation !== null;
    const ticket = await deps.tickets.open({
      threadKey: threadKeyOf(config),
      customerEmail: config.context?.customerEmail ?? null,
      reason: state.escalation ?? "Customer asked for a human operator",
      transcript: transcript(state.messages),
    });
    deps.logger.info("ticket.opened", { traceId: config.context?.traceId, ticketId: ticket.id, technicalProblem });

    return {
      ...(await say(deps.models.translator, state, config, replies.escalated(ticket.id, technicalProblem))),
      outcome: "escalated",
      reason: technicalProblem ? "technical_problem" : "customer_request",
      ticket: { id: ticket.id, reason: ticket.reason },
    };
  };
}
