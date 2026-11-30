/** Answers a blocked or unsafe request with a fixed refusal. */
import { settings } from "../../config/settings.js";
import type { AgentDeps } from "../deps.js";
import { logInjectionAttempt } from "../guard/security-log.js";
import { say } from "../localize.js";
import { replies } from "../replies.js";
import type { AgentNode } from "../state.js";

export function createRefuseNode(deps: Pick<AgentDeps, "logger" | "models">): AgentNode {
  return async (state, config) => {
    // Requests stopped by the pattern filter were logged by the guard; here we log what the classifier caught.
    if (state.intent === "unsafe") {
      logInjectionAttempt(deps.logger, { source: "classifier", rules: [] }, state.messages, config);
    }
    const reason = state.reason ?? "unsafe_request";
    const text = reason === "message_too_long" ? replies.messageTooLong(settings.limits.messageMaxChars) : replies.refusal();
    return { ...(await say(deps.models.translator, state, config, text)), outcome: "refused", reason };
  };
}
