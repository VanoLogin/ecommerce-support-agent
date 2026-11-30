/** Everything the graph needs from the outside. Tests pass fakes, the server passes real services. */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { VectorStoreInterface } from "@langchain/core/vectorstores";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import type { ApprovalService } from "../domain/approvals.js";
import type { Catalog } from "../domain/catalog.js";
import type { OrderRepository } from "../domain/orders.js";
import type { TicketService } from "../domain/tickets.js";
import type { Logger } from "../observability/logger.js";

export interface AgentDeps {
  models: {
    /** Intent classification: a small, cheap model is enough. */
    classifier: BaseChatModel;
    /** Customer-facing answers and tool use. */
    agent: BaseChatModel;
    /** Translates fixed replies into the customer's language. */
    translator: BaseChatModel;
  };
  stores: {
    products: VectorStoreInterface;
    policy: VectorStoreInterface;
  };
  catalog: Catalog;
  orders: OrderRepository;
  approvals: ApprovalService;
  tickets: TicketService;
  checkpointer: BaseCheckpointSaver;
  logger: Logger;
  now: () => Date;
}
