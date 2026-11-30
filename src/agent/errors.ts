/** Error handling shared by graph nodes: provider failures and escalation to a human. */
import { isGraphBubbleUp } from "@langchain/langgraph";
import { errorFields } from "../observability/logger.js";
import type { AgentDeps } from "./deps.js";
import type { AgentNode } from "./state.js";

/** The model provider rejected our credentials or account; retrying will not help. */
export class ProviderUnavailableError extends Error {
  constructor(cause: unknown) {
    super("Model provider is unavailable", { cause });
    this.name = "ProviderUnavailableError";
  }
}

const REJECTION_STATUSES = new Set([401, 402, 403]);

/**
 * True for authentication, billing and permission errors returned by the provider.
 * Agent middleware wraps the original error, so the `cause` chain is checked as well.
 */
export function isProviderRejection(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth++) {
    const { status, lc_error_code: code, cause } = current as { status?: unknown; lc_error_code?: unknown; cause?: unknown };
    if ((typeof status === "number" && REJECTION_STATUSES.has(status)) || code === "MODEL_AUTHENTICATION") return true;
    current = cause;
  }
  return false;
}

export function isProviderUnavailable(error: unknown): boolean {
  return error instanceof ProviderUnavailableError || (error instanceof Error && error.name === "ProviderUnavailableError");
}

/**
 * Wraps a node so that a failure hands the conversation to a human instead of crashing the turn.
 * Graph control-flow signals and provider rejections are passed through.
 */
export function withEscalation(name: string, deps: Pick<AgentDeps, "logger">, node: AgentNode): AgentNode {
  return async (state, config) => {
    try {
      return await node(state, config);
    } catch (error) {
      if (isGraphBubbleUp(error) || config.signal?.aborted) throw error;
      if (isProviderUnavailable(error)) throw error;
      if (isProviderRejection(error)) throw new ProviderUnavailableError(error);
      deps.logger.error("node.failed", { node: name, traceId: config.context?.traceId, ...errorFields(error) });
      return { escalation: `${name} failed: ${error instanceof Error ? error.message : String(error)}` };
    }
  };
}
