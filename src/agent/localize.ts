/**
 * Fixed replies are written in English and translated into the customer's language.
 * The translation is used only if it keeps every identifier intact; otherwise the English text is sent.
 */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { reply } from "./history.js";
import { translatePrompt } from "./prompts/translate.js";
import { INTERNAL_TAG, type AgentStateType } from "./state.js";

/** Order, request, ticket and product identifiers, plus e-mail addresses. */
const PROTECTED_TOKEN = /\b[A-Z]{2,4}-[A-Z0-9]{3,}\b|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

export function protectedTokens(text: string): string[] {
  return [...new Set(text.match(PROTECTED_TOKEN) ?? [])];
}

/** Translates `text` into `language`. Never throws: on any problem the original text is returned. */
export async function localize(model: BaseChatModel, text: string, language: string, config?: RunnableConfig): Promise<string> {
  if (language === "en") return text;
  try {
    const response = await model.invoke([new SystemMessage(translatePrompt(language)), new HumanMessage(text)], {
      ...config,
      tags: [...(config?.tags ?? []), INTERNAL_TAG],
      runName: "localize",
    });
    const translated = response.text.trim();
    const intact = protectedTokens(text).every((token) => translated.includes(token));
    return translated && intact ? translated : text;
  } catch {
    return text;
  }
}

/** State update with one assistant message in the customer's language. */
export async function say(
  translator: BaseChatModel,
  state: Pick<AgentStateType, "language">,
  config: RunnableConfig,
  text: string,
): Promise<ReturnType<typeof reply>> {
  return reply(await localize(translator, text, state.language, config));
}
