/** Classifies the last message: intent, language and a standalone search query, in one structured call. */
import * as z from "zod";
import { SystemMessage } from "@langchain/core/messages";
import { isGraphBubbleUp } from "@langchain/langgraph";
import { errorFields } from "../../observability/logger.js";
import type { AgentDeps } from "../deps.js";
import { isProviderRejection, withEscalation } from "../errors.js";
import { recentMessages } from "../history.js";
import { normalizeLanguage } from "../language.js";
import { CLASSIFY_PROMPT } from "../prompts/classify.js";
import { INTERNAL_TAG, IntentSchema, type AgentNode } from "../state.js";

export const ClassificationSchema = z.object({
  intent: IntentSchema.describe("Category of the customer's last message"),
  language: z.string().describe("ISO 639-1 code of the language of the last message"),
  searchQuery: z.string().describe("Standalone English search query for the last message"),
});

/** How many recent messages the classifier sees. */
const CLASSIFIER_WINDOW = 6;
/** A second attempt covers a truncated or malformed reply; after that the turn goes to a human. */
const ATTEMPTS = 2;

export function createClassifyNode(deps: Pick<AgentDeps, "models" | "logger">): AgentNode {
  // A forced tool call returns the fields directly. A free-text JSON reply can be cut short
  // when the model spends its output budget on reasoning first.
  const classifier = deps.models.classifier.withStructuredOutput(ClassificationSchema, {
    name: "classify_message",
    method: "functionCalling",
  });

  return withEscalation("classify", deps, async (state, config) => {
    const messages = [new SystemMessage(CLASSIFY_PROMPT), ...recentMessages(state.messages, CLASSIFIER_WINDOW)];
    const options = { ...config, tags: [...(config.tags ?? []), INTERNAL_TAG], runName: "classify" };

    for (let attempt = 1; ; attempt++) {
      try {
        // Validated again here: an invalid classification must fail loudly, not route the message at random.
        const { intent, language, searchQuery } = ClassificationSchema.parse(await classifier.invoke(messages, options));
        return { intent, language: normalizeLanguage(language), searchQuery: searchQuery.trim() };
      } catch (error) {
        const final = attempt >= ATTEMPTS || isGraphBubbleUp(error) || isProviderRejection(error) || config.signal?.aborted;
        if (final) throw error;
        deps.logger.warn("classify.retry", { traceId: config.context?.traceId, attempt, ...errorFields(error) });
      }
    }
  });
}
