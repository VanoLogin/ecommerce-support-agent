/** Wires the real services together: stores, domain logic, models, vector collections and the graph. */
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { isProviderRejection } from "./agent/errors.js";
import { createSupportGraph } from "./agent/graph.js";
import type { AppServices, AssistantStatus } from "./api/context.js";
import { createChatService, type ChatService } from "./app/chat-service.js";
import { env } from "./config/env.js";
import { settings } from "./config/settings.js";
import { createApprovalService, type ApprovalService } from "./domain/approvals.js";
import { loadCatalog, type Catalog } from "./domain/catalog.js";
import { loadUserDirectory, type UserDirectory } from "./domain/customers.js";
import { createOrderRepository, type OrderRepository } from "./domain/orders.js";
import { createTicketService, type TicketService } from "./domain/tickets.js";
import { buildPolicyDocuments, buildProductDocuments } from "./knowledge/documents.js";
import { openCollection } from "./knowledge/vector-store.js";
import { createChatModel, createEmbeddings } from "./llm/models.js";
import { errorFields, type Logger } from "./observability/logger.js";
import { createFileStore, type RecordStore } from "./storage/record-store.js";

export interface Domain {
  catalog: Catalog;
  orders: OrderRepository;
  approvals: ApprovalService;
  tickets: TicketService;
  users: UserDirectory;
  now: () => Date;
}

/** Store logic on top of the seed data and a record store. */
export function createDomain(records: RecordStore, now: () => Date = () => new Date()): Domain {
  const orders = createOrderRepository({ seedFile: settings.paths.orders, records, now });
  return {
    catalog: loadCatalog(settings.paths.products),
    orders,
    approvals: createApprovalService({ records, orders, now }),
    tickets: createTicketService({ records, now }),
    users: loadUserDirectory(settings.paths.customers),
    now,
  };
}

export interface AssistantOptions {
  apiKey: string;
  agentModel?: string;
  classifierModel?: string;
  /** Defaults to SQLite on disk. */
  checkpointer?: BaseCheckpointSaver;
  /** Rebuild the vector collections even if nothing changed. */
  reindex?: boolean;
}

export interface Assistant {
  chat: ChatService;
  status: Extract<AssistantStatus, { available: true }>;
  indexed: { products: boolean; policy: boolean };
}

/** Builds the model-backed part: embeddings, vector collections, graph and chat service. */
export async function createAssistant(domain: Domain, logger: Logger, options: AssistantOptions): Promise<Assistant> {
  const provider = { apiKey: options.apiKey, baseUrl: env.OPENROUTER_BASE_URL };
  const models = { agent: options.agentModel ?? settings.models.agent, classifier: options.classifierModel ?? settings.models.classifier };

  const embeddings = createEmbeddings(provider, settings.models.embedding);
  const qdrantUrl = settings.qdrant.url;
  const open = (name: string, documents: Parameters<typeof openCollection>[0]["documents"]) =>
    openCollection({
      name,
      documents,
      embeddings,
      embeddingId: `${env.OPENROUTER_BASE_URL}|${settings.models.embedding}`,
      cacheDir: settings.paths.vectors,
      force: options.reindex,
      qdrant: qdrantUrl ? { url: qdrantUrl, collectionName: `${settings.qdrant.collectionPrefix}_${name}` } : undefined,
    });

  const policyDocuments = await buildPolicyDocuments(settings.paths.knowledge);
  const [products, policy] = await Promise.all([open("products", buildProductDocuments(domain.catalog)), open("policy", policyDocuments)]);

  let checkpointer = options.checkpointer;
  if (!checkpointer) {
    mkdirSync(path.dirname(settings.paths.checkpoints), { recursive: true });
    checkpointer = SqliteSaver.fromConnString(settings.paths.checkpoints);
  }

  // Budgets leave room for reasoning tokens some models emit before the answer.
  const translator = createChatModel(provider, models.classifier, { maxTokens: 2000 });
  const graph = createSupportGraph({
    models: {
      classifier: createChatModel(provider, models.classifier, { maxTokens: 500 }),
      agent: createChatModel(provider, models.agent),
      translator,
    },
    stores: { products: products.store, policy: policy.store },
    catalog: domain.catalog,
    orders: domain.orders,
    approvals: domain.approvals,
    tickets: domain.tickets,
    checkpointer,
    logger,
    now: domain.now,
  });

  return {
    chat: createChatService({ graph, translator, logger }),
    status: { available: true, vectorStore: products.backend, models },
    indexed: { products: products.indexed, policy: policy.indexed },
  };
}

export interface ServiceOptions {
  apiKey: string | undefined;
  sessionSecret: string | undefined;
}

/** Services for the HTTP server. Without a usable API key the app still starts and reports itself unavailable. */
export async function createServices(
  logger: Logger,
  options: ServiceOptions = { apiKey: env.OPENROUTER_API_KEY, sessionSecret: env.SESSION_SECRET },
): Promise<AppServices> {
  const domain = createDomain(createFileStore(settings.paths.records));

  const sessionSecret = options.sessionSecret ?? randomBytes(32).toString("hex");
  if (!options.sessionSecret)
    logger.warn("startup.session_secret_generated", { hint: "Set SESSION_SECRET to keep sessions valid across restarts" });

  const base = { users: domain.users, approvals: domain.approvals, tickets: domain.tickets, logger, sessionSecret };
  const unavailable = (reason: string): AppServices => ({ ...base, chat: null, status: { available: false, reason } });

  if (!options.apiKey) {
    logger.error("startup.assistant_unavailable", {
      reason: "missing_api_key",
      hint: "Set OPENROUTER_API_KEY in .env (see .env.example) and restart",
    });
    return unavailable("missing_api_key");
  }

  try {
    const assistant = await createAssistant(domain, logger, { apiKey: options.apiKey });
    logger.info("startup.assistant_ready", { ...assistant.status, indexed: assistant.indexed });
    return { ...base, chat: assistant.chat, status: assistant.status };
  } catch (error) {
    const reason = isProviderRejection(error) ? "provider_rejected_key" : "startup_failed";
    logger.error("startup.assistant_unavailable", { reason, ...errorFields(error) });
    return unavailable(reason);
  }
}
