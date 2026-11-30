/**
 * The support graph.
 *
 *   START -> guard -+-> refuse -> END                         (blocked input)
 *                   +-> classify -+-> product_agent -+
 *                                 +-> order_agent   -+-> END, or escalate when a node failed
 *                                 +-> policy_rag    -+
 *                                 +-> fallback      -+
 *                                 +-> prepare_request -> submit_request (waits for the customer) -> END
 *                                 +-> escalate -> END
 *                                 +-> refuse -> END           (unsafe intent)
 */
import { END, START, StateGraph } from "@langchain/langgraph";
import type { AgentDeps } from "./deps.js";
import { createOrderNode, createProductNode } from "./nodes/agents.js";
import { createClassifyNode } from "./nodes/classify.js";
import { createEscalateNode } from "./nodes/escalate.js";
import { createFallbackNode } from "./nodes/fallback.js";
import { createGuardNode } from "./nodes/guard.js";
import { createPolicyNode } from "./nodes/policy.js";
import { createRefuseNode } from "./nodes/refuse.js";
import { createPrepareRequestNode, createSubmitRequestNode } from "./nodes/request.js";
import { AgentState, ContextSchema, type AgentStateType, type Intent } from "./state.js";

/** Which node handles each intent. */
const ROUTES = {
  product: "product_agent",
  order: "order_agent",
  policy: "policy_rag",
  cancel: "prepare_request",
  return: "prepare_request",
  human: "escalate",
  other: "fallback",
  unsafe: "refuse",
} as const satisfies Record<Intent, string>;

/**
 * Terminal node used as the author of messages added from outside a turn,
 * such as an administrator's decision. Writing as this node leaves nothing to run next.
 */
export const EXTERNAL_WRITER = "refuse";

const routeAfterGuard = (state: AgentStateType) => (state.outcome === "refused" ? "refuse" : "classify");
const routeByIntent = (state: AgentStateType) => (state.escalation ? "escalate" : ROUTES[state.intent ?? "other"]);
const routeAfterAnswer = (state: AgentStateType) => (state.escalation ? "escalate" : END);
const routeAfterPrepare = (state: AgentStateType) => (state.escalation ? "escalate" : state.draft ? "submit_request" : END);

export function createSupportGraph(deps: AgentDeps) {
  return new StateGraph(AgentState, ContextSchema)
    .addNode("guard", createGuardNode(deps))
    .addNode("refuse", createRefuseNode(deps))
    .addNode("classify", createClassifyNode(deps))
    .addNode("product_agent", createProductNode(deps))
    .addNode("order_agent", createOrderNode(deps))
    .addNode("policy_rag", createPolicyNode(deps))
    .addNode("fallback", createFallbackNode(deps))
    .addNode("prepare_request", createPrepareRequestNode(deps))
    .addNode("submit_request", createSubmitRequestNode(deps))
    .addNode("escalate", createEscalateNode(deps))
    .addEdge(START, "guard")
    .addConditionalEdges("guard", routeAfterGuard, ["refuse", "classify"])
    .addConditionalEdges("classify", routeByIntent, [
      "product_agent",
      "order_agent",
      "policy_rag",
      "fallback",
      "prepare_request",
      "escalate",
      "refuse",
    ])
    .addConditionalEdges("product_agent", routeAfterAnswer, ["escalate", END])
    .addConditionalEdges("order_agent", routeAfterAnswer, ["escalate", END])
    .addConditionalEdges("policy_rag", routeAfterAnswer, ["escalate", END])
    .addConditionalEdges("fallback", routeAfterAnswer, ["escalate", END])
    .addConditionalEdges("prepare_request", routeAfterPrepare, ["escalate", "submit_request", END])
    .addConditionalEdges("submit_request", routeAfterAnswer, ["escalate", END])
    .addEdge("refuse", END)
    .addEdge("escalate", END)
    .compile({ checkpointer: deps.checkpointer });
}

export type SupportGraph = ReturnType<typeof createSupportGraph>;
