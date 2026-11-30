/** Tool-using agents: the product consultant and the order specialist. Both only have read-only tools. */
import type { StructuredToolInterface } from "@langchain/core/tools";
import { createAgent, dynamicSystemPromptMiddleware, modelCallLimitMiddleware } from "langchain";
import { settings } from "../../config/settings.js";
import type { AgentDeps } from "../deps.js";
import { withEscalation } from "../errors.js";
import { finalMessage, recentMessages } from "../history.js";
import { orderPrompt } from "../prompts/order.js";
import { productPrompt } from "../prompts/product.js";
import { ContextSchema, type AgentContext, type AgentNode } from "../state.js";
import { createOrderTools } from "../tools/orders.js";
import { createProductTools } from "../tools/products.js";

interface AgentSpec {
  name: string;
  tools: StructuredToolInterface[];
  /** Builds the system prompt for the customer's language. */
  prompt: (language: string | undefined) => string;
}

/** Wraps a tool-calling agent as a graph node that adds only the final answer to the history. */
function createAgentNode(deps: AgentDeps, spec: AgentSpec): AgentNode {
  const agent = createAgent({
    name: spec.name,
    model: deps.models.agent,
    tools: spec.tools,
    contextSchema: ContextSchema,
    middleware: [
      dynamicSystemPromptMiddleware<AgentContext>((_state, runtime) => spec.prompt(runtime.context?.language)),
      // Hard stop for a model that keeps calling tools.
      modelCallLimitMiddleware({ runLimit: settings.limits.modelCallsPerRun, exitBehavior: "end" }),
    ],
  });

  return withEscalation(spec.name, deps, async (state, config) => {
    const result = await agent.invoke(
      { messages: recentMessages(state.messages) },
      { ...config, runName: spec.name, context: { ...config.context, language: state.language } },
    );
    return { messages: [finalMessage(result.messages)], outcome: "answered" };
  });
}

export function createProductNode(deps: AgentDeps): AgentNode {
  return createAgentNode(deps, { name: "product_agent", tools: createProductTools(deps), prompt: productPrompt });
}

export function createOrderNode(deps: AgentDeps): AgentNode {
  return createAgentNode(deps, { name: "order_agent", tools: createOrderTools(deps), prompt: orderPrompt });
}
