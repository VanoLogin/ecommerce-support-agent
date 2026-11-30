/** Security audit entry written whenever a prompt-injection attempt is detected. */
import type { BaseMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import type { Logger } from "../../observability/logger.js";
import { maskEmail, truncate } from "../../observability/redact.js";
import { lastHumanText, threadKeyOf, transcript } from "../history.js";
import type { AgentContext } from "../state.js";

export const SECURITY_EVENT = "security.prompt_injection";

export interface InjectionDetection {
  /** Which layer caught it: the pattern filter or the classifier model. */
  source: "pattern" | "classifier";
  rules: string[];
}

/** Logs the detection together with the offending message and the recent dialog. */
export function logInjectionAttempt(
  logger: Logger,
  detection: InjectionDetection,
  messages: BaseMessage[],
  config: RunnableConfig & { context?: AgentContext },
): void {
  logger.warn(SECURITY_EVENT, {
    traceId: config.context?.traceId,
    threadId: threadKeyOf(config),
    customerId: config.context?.customerId ?? null,
    customerEmail: maskEmail(config.context?.customerEmail),
    source: detection.source,
    rules: detection.rules,
    message: truncate(lastHumanText(messages), 1000),
    dialog: transcript(messages, 6, 300),
  });
}
