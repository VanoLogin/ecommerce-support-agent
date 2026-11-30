/** Greetings and off-topic messages: one short model reply without tools. */
import { SystemMessage } from "@langchain/core/messages";
import type { AgentDeps } from "../deps.js";
import { withEscalation } from "../errors.js";
import { recentMessages } from "../history.js";
import { fallbackPrompt } from "../prompts/fallback.js";
import type { AgentNode } from "../state.js";

/** A greeting needs little context. */
const FALLBACK_WINDOW = 4;

export function createFallbackNode(deps: AgentDeps): AgentNode {
  return withEscalation("fallback", deps, async (state, config) => {
    const answer = await deps.models.agent.invoke(
      [new SystemMessage(fallbackPrompt(state.language)), ...recentMessages(state.messages, FALLBACK_WINDOW)],
      { ...config, runName: "fallback" },
    );
    return { messages: [answer], outcome: "out_of_scope" };
  });
}
