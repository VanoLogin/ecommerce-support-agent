/** Classifies the last message: intent, language and a standalone search query, in one structured call. */
import * as z from "zod";
import { SystemMessage } from "@langchain/core/messages";
import type { AgentDeps } from "../deps.js";
import { withEscalation } from "../errors.js";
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

export function createClassifyNode(deps: Pick<AgentDeps, "models" | "logger">): AgentNode {
  const classifier = deps.models.classifier.withStructuredOutput(ClassificationSchema, { name: "classify_message", method: "jsonSchema" });

  return withEscalation("classify", deps, async (state, config) => {
    const output = await classifier.invoke([new SystemMessage(CLASSIFY_PROMPT), ...recentMessages(state.messages, CLASSIFIER_WINDOW)], {
      ...config,
      tags: [...(config.tags ?? []), INTERNAL_TAG],
      runName: "classify",
    });
    // Validated again here: an invalid classification must fail loudly, not route the message at random.
    const { intent, language, searchQuery } = ClassificationSchema.parse(output);
    return { intent, language: normalizeLanguage(language), searchQuery: searchQuery.trim() };
  });
}
