/** Helpers for reading the conversation history. */
import { AIMessage, isAIMessage, isHumanMessage, type BaseMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { settings } from "../config/settings.js";

/** State update that adds one assistant message. */
export function reply(text: string): { messages: AIMessage[] } {
  return { messages: [new AIMessage(text)] };
}

/** Last `limit` messages, starting from a customer message so the model never sees an answer without its question. */
export function recentMessages(messages: BaseMessage[], limit: number = settings.limits.historyWindow): BaseMessage[] {
  const window = messages.slice(-limit);
  const firstHuman = window.findIndex((message) => isHumanMessage(message));
  return firstHuman > 0 ? window.slice(firstHuman) : window;
}

/** Text of the customer's most recent message. */
export function lastHumanText(messages: BaseMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message && isHumanMessage(message)) return message.text;
  }
  return "";
}

/** Text of the last message when it is an assistant message. */
export function lastAssistantText(messages: BaseMessage[]): string {
  const last = messages.at(-1);
  return last && isAIMessage(last) ? last.text : "";
}

/** Last message of an agent run, i.e. its final answer. */
export function finalMessage(messages: BaseMessage[]): BaseMessage {
  const last = messages.at(-1);
  if (!last) throw new Error("Agent returned no messages");
  return last;
}

/** Plain transcript of the most recent messages, for tickets and security logs. */
export function transcript(messages: BaseMessage[], limit = 6, maxChars = 500): { role: string; text: string }[] {
  return messages
    .slice(-limit)
    .filter((message) => message.text)
    .map((message) => ({ role: isAIMessage(message) ? "assistant" : "customer", text: message.text.slice(0, maxChars) }));
}

/** Conversation identifier of the current run. */
export function threadKeyOf(config: RunnableConfig): string {
  return String((config.configurable as { thread_id?: unknown } | undefined)?.thread_id ?? "unknown");
}
