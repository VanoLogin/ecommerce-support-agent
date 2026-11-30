/** The structured result of one conversation turn, validated before it leaves the service. */
import * as z from "zod";
import { lastAssistantText } from "../agent/history.js";
import { replies } from "../agent/replies.js";
import {
  ApprovalRefSchema,
  CitationSchema,
  IntentSchema,
  OutcomeSchema,
  RequestDraftSchema,
  TicketRefSchema,
  type AgentStateType,
} from "../agent/state.js";
import type { TurnTrace } from "../observability/trace.js";

export const TurnResultSchema = z.object({
  threadId: z.string(),
  traceId: z.string(),
  outcome: OutcomeSchema,
  /** Machine-readable detail of the outcome, e.g. `order_not_found`. */
  reason: z.string().nullable(),
  intent: IntentSchema.nullable(),
  language: z.string(),
  /** Human-readable reply shown to the customer. */
  summary: z.string(),
  /** One-line account of how the turn was handled. */
  decision: z.string(),
  toolCalls: z.array(
    z.object({
      name: z.string(),
      args: z.unknown(),
      ok: z.boolean(),
      durationMs: z.number(),
      error: z.string().optional(),
    }),
  ),
  citations: z.array(CitationSchema),
  /** Present while the customer has to confirm a request. */
  confirmation: RequestDraftSchema.nullable(),
  approval: ApprovalRefSchema.nullable(),
  ticket: TicketRefSchema.nullable(),
  usage: z.object({ modelCalls: z.number(), inputTokens: z.number(), outputTokens: z.number() }),
  durationMs: z.number(),
});

export type TurnResult = z.infer<typeof TurnResultSchema>;

export interface TurnMeta {
  threadId: string;
  traceId: string;
  trace: TurnTrace;
  startedAt: number;
}

/** `intent=order; path=guard>classify>order_agent; tools=get_order_status; outcome=answered`. */
function describeDecision(intent: string | null, trace: TurnTrace, outcome: string, reason: string | null): string {
  const tools = trace.toolCalls.map((call) => call.name);
  return [
    `intent=${intent ?? "none"}`,
    `path=${trace.nodes.join(">") || "none"}`,
    `tools=${tools.join(",") || "none"}`,
    `outcome=${outcome}${reason ? `(${reason})` : ""}`,
  ].join("; ");
}

function finish(
  meta: TurnMeta,
  fields: Omit<TurnResult, "threadId" | "traceId" | "decision" | "toolCalls" | "usage" | "durationMs">,
): TurnResult {
  return TurnResultSchema.parse({
    ...fields,
    threadId: meta.threadId,
    traceId: meta.traceId,
    decision: describeDecision(fields.intent, meta.trace, fields.outcome, fields.reason),
    toolCalls: meta.trace.toolCalls,
    usage: meta.trace.usage,
    durationMs: Date.now() - meta.startedAt,
  });
}

/** Result of a turn the graph completed or paused. */
export function resultFromState(meta: TurnMeta, values: AgentStateType, awaitingConfirmation: boolean): TurnResult {
  return finish(meta, {
    outcome: values.outcome,
    reason: values.reason,
    intent: values.intent,
    language: values.language,
    summary: lastAssistantText(values.messages),
    citations: values.citations,
    confirmation: awaitingConfirmation ? values.draft : null,
    approval: values.approval,
    ticket: values.ticket,
  });
}

/** Result of a turn answered without running the graph. */
export function fixedResult(
  meta: TurnMeta,
  fields: { outcome: TurnResult["outcome"]; reason: string; summary: string; language?: string },
): TurnResult {
  return finish(meta, {
    outcome: fields.outcome,
    reason: fields.reason,
    intent: null,
    language: fields.language ?? "en",
    summary: fields.summary,
    citations: [],
    confirmation: null,
    approval: null,
    ticket: null,
  });
}

/** Result returned when the assistant cannot run at all. */
export function unavailableResult(meta: TurnMeta, reason: string): TurnResult {
  return fixedResult(meta, { outcome: "unavailable", reason, summary: replies.unavailable() });
}
