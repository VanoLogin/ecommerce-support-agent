/** Services the HTTP layer depends on, and the per-request variables it sets. */
import type { ChatService } from "../app/chat-service.js";
import type { ApprovalService } from "../domain/approvals.js";
import type { UserDirectory } from "../domain/customers.js";
import type { TicketService } from "../domain/tickets.js";
import type { User } from "../domain/types.js";
import type { Logger } from "../observability/logger.js";

/** Why the assistant cannot serve chat requests, or that it can. */
export type AssistantStatus =
  { available: true; vectorStore: string; models: { agent: string; classifier: string } } | { available: false; reason: string };

export interface AppServices {
  users: UserDirectory;
  approvals: ApprovalService;
  tickets: TicketService;
  logger: Logger;
  sessionSecret: string;
  /** Null when the assistant is unavailable, e.g. no API key is configured. */
  chat: ChatService | null;
  status: AssistantStatus;
}

export type AppEnv = { Variables: { user: User } };
