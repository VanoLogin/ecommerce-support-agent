/**
 * Runs conversation turns. The single entry point for the HTTP API, the stream and the tests:
 * it builds the run configuration, turns graph output into events and produces the structured result.
 */
import { randomUUID } from "node:crypto";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, AIMessageChunk, HumanMessage, isAIMessage, isToolMessage, type BaseMessage } from "@langchain/core/messages";
import { Command, isInterrupted } from "@langchain/langgraph";
import { isProviderUnavailable } from "../agent/errors.js";
import { EXTERNAL_WRITER, type SupportGraph } from "../agent/graph.js";
import { localize } from "../agent/localize.js";
import type { ConfirmationRequest } from "../agent/nodes/request.js";
import { replies } from "../agent/replies.js";
import { INTERNAL_TAG, type AgentStateType, type RequestDraft } from "../agent/state.js";
import { settings } from "../config/settings.js";
import type { ApprovalRequest } from "../domain/types.js";
import { errorFields, type Logger } from "../observability/logger.js";
import { maskEmail, truncate } from "../observability/redact.js";
import { TurnTrace } from "../observability/trace.js";
import { interpretConfirmation } from "./confirmation.js";
import { createKeyedLock } from "./keyed-lock.js";
import { fixedResult, resultFromState, unavailableResult, type TurnMeta, type TurnResult } from "./turn-result.js";

export interface ChatUser {
  id: string;
  email: string;
  name: string;
}

export interface Session {
  threadId: string;
  user: ChatUser;
}

/** A new customer message, or the answer to a pending confirmation. */
export type TurnInput = { message: string } | { confirm: boolean };

export type ChatEvent =
  | { type: "token"; text: string }
  | { type: "tool_call"; name: string }
  | { type: "tool_result"; name: string; preview: string }
  | { type: "confirmation"; draft: RequestDraft }
  | { type: "done"; result: TurnResult };

export interface HistoryItem {
  role: "user" | "assistant";
  text: string;
}

export interface ChatService {
  /** Runs one turn and yields progress events; the last event carries the result. */
  stream(input: TurnInput, session: Session): AsyncGenerator<ChatEvent>;
  /** Runs one turn and returns only the result. */
  run(input: TurnInput, session: Session): Promise<TurnResult>;
  history(session: Session): Promise<HistoryItem[]>;
  /** Posts an administrator's decision into the conversation the request came from. */
  postDecision(request: ApprovalRequest): Promise<void>;
}

type GraphInput = Parameters<SupportGraph["stream"]>[0];

/** A confirmation resumes the paused run; a message starts a new one. */
function toGraphInput(input: TurnInput, confirm: boolean | undefined): GraphInput {
  if (confirm !== undefined) return new Command({ resume: { confirmed: confirm } });
  return { messages: [new HumanMessage("message" in input ? input.message : "")] };
}

/** Conversations are stored per user, so one customer can never open another customer's thread. */
export function threadKey(session: Session): string {
  return `${session.user.id}:${session.threadId}`;
}

export function createChatService(deps: { graph: SupportGraph; translator: BaseChatModel; logger: Logger }): ChatService {
  const { graph } = deps;
  const locks = createKeyedLock();

  /** The request draft the conversation is waiting on, if it is paused for confirmation. */
  async function pendingDraft(key: string): Promise<{ values: AgentStateType; draft: RequestDraft | null }> {
    const snapshot = await graph.getState({ configurable: { thread_id: key } });
    const paused = snapshot.tasks.some((task) => task.interrupts.length > 0);
    const values = snapshot.values as AgentStateType;
    return { values, draft: paused ? (values.draft ?? null) : null };
  }

  async function* turn(input: TurnInput, session: Session, key: string): AsyncGenerator<ChatEvent> {
    const traceId = randomUUID();
    const log = deps.logger.child({ traceId, threadId: session.threadId, customerId: session.user.id });
    const meta: TurnMeta = { threadId: session.threadId, traceId, trace: new TurnTrace(log), startedAt: Date.now() };
    log.info("turn.started", {
      customerEmail: maskEmail(session.user.email),
      input: "message" in input ? "message" : "confirmation",
      ...("message" in input ? { chars: input.message.length } : { confirm: input.confirm }),
    });

    let result: TurnResult;
    try {
      const pending = await pendingDraft(key);
      const typedAnswer = "message" in input && pending.draft ? interpretConfirmation(input.message) : undefined;
      const confirm = "confirm" in input ? input.confirm : typedAnswer;

      if ("confirm" in input && !pending.draft) {
        const language = pending.values.language ?? "en";
        const summary = await localize(deps.translator, replies.confirmationExpired(), language);
        result = fixedResult(meta, { outcome: "rejected", reason: "confirmation_expired", summary, language });
      } else {
        const config = {
          configurable: { thread_id: key },
          // `language` is filled in per node from the classified message.
          context: {
            customerId: session.user.id,
            customerEmail: session.user.email,
            customerName: session.user.name,
            traceId,
            language: undefined,
          },
          callbacks: [meta.trace],
          recursionLimit: settings.limits.recursionLimit,
          signal: AbortSignal.timeout(settings.limits.turnTimeoutMs),
        };

        let confirmation: RequestDraft | null = null;
        const announced = new Set<string>();
        /** Arguments the model asked for, by tool call id; used when a call fails before the tool runs. */
        const requestedArgs = new Map<string, unknown>();
        const stream = await graph.stream(toGraphInput(input, confirm), { ...config, streamMode: ["messages", "updates"] });

        for await (const [mode, chunk] of stream) {
          if (mode === "updates") {
            if (isInterrupted<ConfirmationRequest>(chunk)) {
              confirmation = chunk.__interrupt__[0]?.value?.draft ?? null;
              if (confirmation) yield { type: "confirmation", draft: confirmation };
            } else {
              for (const node of Object.keys(chunk)) meta.trace.recordNode(node);
            }
            continue;
          }

          const [message, metadata] = chunk as [BaseMessage, { tags?: string[] }];
          if (metadata.tags?.includes(INTERNAL_TAG)) continue;
          if (isToolMessage(message)) {
            const name = message.name ?? "tool";
            if (message.status === "error") {
              meta.trace.recordRejectedCall({
                id: message.tool_call_id,
                name,
                args: requestedArgs.get(message.tool_call_id) ?? null,
                error: message.text,
              });
            }
            yield { type: "tool_result", name, preview: truncate(message.text, 120) };
            continue;
          }
          if (!isAIMessage(message)) continue;

          // A message that requests tools is announced once per call; its text is not shown.
          for (const call of message.tool_calls ?? []) {
            if (call.id) requestedArgs.set(call.id, call.args);
          }
          const chunkCalls = AIMessageChunk.isInstance(message) ? (message.tool_call_chunks ?? []) : [];
          const calls = [...(message.tool_calls ?? []), ...chunkCalls];
          if (calls.length > 0) {
            for (const call of calls) {
              const id = call.id ?? call.name ?? "";
              if (call.name && !announced.has(id)) {
                announced.add(id);
                yield { type: "tool_call", name: call.name };
              }
            }
            continue;
          }
          if (message.text) yield { type: "token", text: message.text };
        }

        // The result is read from the saved state, so it is exact even if some tokens were not streamed.
        const snapshot = await graph.getState({ configurable: { thread_id: key } });
        result = resultFromState(meta, snapshot.values as AgentStateType, confirmation !== null);
      }
    } catch (error) {
      const reason = isProviderUnavailable(error) ? "provider_unavailable" : "internal_error";
      log.error("turn.failed", { reason, ...errorFields(error) });
      result = unavailableResult(meta, reason);
    }

    log.info("turn.completed", {
      outcome: result.outcome,
      reason: result.reason,
      intent: result.intent,
      language: result.language,
      decision: result.decision,
      tools: result.toolCalls.map((call) => call.name),
      approvalId: result.approval?.id ?? null,
      ticketId: result.ticket?.id ?? null,
      usage: result.usage,
      durationMs: result.durationMs,
    });
    yield { type: "done", result };
  }

  async function* stream(input: TurnInput, session: Session): AsyncGenerator<ChatEvent> {
    const key = threadKey(session);
    const release = await locks.acquire(key);
    try {
      yield* turn(input, session, key);
    } finally {
      release();
    }
  }

  return {
    stream,

    async run(input, session) {
      let result: TurnResult | undefined;
      for await (const event of stream(input, session)) {
        if (event.type === "done") result = event.result;
      }
      if (!result) throw new Error("Turn finished without a result");
      return result;
    },

    async history(session) {
      const snapshot = await graph.getState({ configurable: { thread_id: threadKey(session) } });
      const messages: BaseMessage[] = (snapshot.values as Partial<AgentStateType>).messages ?? [];
      return messages
        .filter((message) => message.text)
        .map((message) => ({ role: isAIMessage(message) ? "assistant" : "user", text: message.text }));
    },

    async postDecision(request) {
      const text =
        request.status === "approved"
          ? replies.decisionApproved(request)
          : request.status === "rejected"
            ? replies.decisionRejected(request)
            : replies.decisionFailed(request);
      // Waits for a turn that may be running in the same conversation.
      const release = await locks.acquire(request.threadKey);
      try {
        const localized = await localize(deps.translator, text, request.language);
        await graph.updateState(
          { configurable: { thread_id: request.threadKey } },
          { messages: [new AIMessage(localized)] },
          EXTERNAL_WRITER,
        );
        deps.logger.info("approval.notified", { approvalId: request.id, status: request.status });
      } catch (error) {
        // The decision itself is already stored; a failed notification must not undo it.
        deps.logger.error("approval.notify_failed", { approvalId: request.id, ...errorFields(error) });
      } finally {
        release();
      }
    },
  };
}
