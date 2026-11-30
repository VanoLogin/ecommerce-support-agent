/** Graph state, per-request context and the shared vocabulary of intents and outcomes. */
import * as z from "zod";
import { MessagesValue, StateSchema, type GraphNode } from "@langchain/langgraph";

/** What the customer wants; decides which branch of the graph handles the message. */
export const INTENTS = ["product", "order", "policy", "cancel", "return", "human", "other", "unsafe"] as const;
export const IntentSchema = z.enum(INTENTS);
export type Intent = z.infer<typeof IntentSchema>;

/** How a turn ended. Part of the structured result returned to clients. */
export const OUTCOMES = [
  "answered",
  "needs_info",
  "needs_confirmation",
  "pending_approval",
  "rejected",
  "escalated",
  "refused",
  "out_of_scope",
  "unavailable",
] as const;
export const OutcomeSchema = z.enum(OUTCOMES);
export type Outcome = z.infer<typeof OutcomeSchema>;

export const CitationSchema = z.object({
  n: z.number(),
  source: z.string(),
  title: z.string(),
});
export type Citation = z.infer<typeof CitationSchema>;

const ApprovalTypeSchema = z.enum(["cancel_order", "return_order"]);

/** A request prepared for the customer to confirm before it goes to an administrator. */
export const RequestDraftSchema = z.object({
  type: ApprovalTypeSchema,
  orderId: z.string(),
  items: z.array(z.object({ sku: z.string(), name: z.string(), qty: z.number() })),
  reason: z.string(),
  warnings: z.array(z.string()),
});
export type RequestDraft = z.infer<typeof RequestDraftSchema>;

export const ApprovalRefSchema = z.object({
  id: z.string(),
  type: ApprovalTypeSchema,
  orderId: z.string(),
  status: z.enum(["pending", "approved", "rejected", "failed"]),
});
export type ApprovalRef = z.infer<typeof ApprovalRefSchema>;

export const TicketRefSchema = z.object({
  id: z.string(),
  reason: z.string(),
});
export type TicketRef = z.infer<typeof TicketRefSchema>;

export const AgentState = new StateSchema({
  /** Conversation history: customer messages and final assistant replies only. */
  messages: MessagesValue,
  intent: IntentSchema.nullable().default(null),
  /** Language of the customer's last message (ISO 639-1). */
  language: z.string().default("en"),
  /** Standalone English search query derived from the last message. */
  searchQuery: z.string().default(""),
  outcome: OutcomeSchema.default("answered"),
  /** Machine-readable detail for the outcome, e.g. `order_not_found`. */
  reason: z.string().nullable().default(null),
  /** Set when a node failed; routes the turn to a human operator. */
  escalation: z.string().nullable().default(null),
  citations: z.array(CitationSchema).default(() => []),
  draft: RequestDraftSchema.nullable().default(null),
  approval: ApprovalRefSchema.nullable().default(null),
  ticket: TicketRefSchema.nullable().default(null),
});

export type AgentStateType = typeof AgentState.State;

/** Fields that describe a single turn and are cleared when the next one starts. */
export const TURN_RESET = {
  intent: null,
  outcome: "answered",
  reason: null,
  escalation: null,
  citations: [],
  draft: null,
  approval: null,
  ticket: null,
} satisfies Partial<AgentStateType>;

/** Trusted request data. It comes from the authenticated session, never from message text. */
export const ContextSchema = z.object({
  customerId: z.string().optional(),
  customerEmail: z.string().optional(),
  customerName: z.string().optional(),
  language: z.string().optional(),
  traceId: z.string().optional(),
});
export type AgentContext = z.infer<typeof ContextSchema>;

export type AgentNode = GraphNode<typeof AgentState, AgentContext>;

/** Tag for model calls whose tokens must not be streamed to the customer. */
export const INTERNAL_TAG = "internal";
