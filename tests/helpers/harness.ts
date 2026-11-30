/**
 * Test harness: the full support graph on fake models and in-memory stores.
 * No network and no API key are involved.
 */
import { MemoryVectorStore } from "@langchain/classic/vectorstores/memory";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseMessage } from "@langchain/core/messages";
import { RunnableLambda } from "@langchain/core/runnables";
import { fakeModel } from "@langchain/core/testing";
import { MemorySaver } from "@langchain/langgraph";
import type { AgentDeps } from "../../src/agent/deps.js";
import { createSupportGraph, type SupportGraph } from "../../src/agent/graph.js";
import type { Intent } from "../../src/agent/state.js";
import { createChatService, type ChatService, type Session } from "../../src/app/chat-service.js";
import { settings } from "../../src/config/settings.js";
import { buildPolicyDocuments, buildProductDocuments } from "../../src/knowledge/documents.js";
import { createLogger, memorySink, type LogEntry } from "../../src/observability/logger.js";
import { createDomain, type Domain } from "../../src/runtime.js";
import { createMemoryStore, type RecordStore } from "../../src/storage/record-store.js";
import { HashEmbeddings } from "./hash-embeddings.js";

export type FakeModel = ReturnType<typeof fakeModel>;

/** Fixed clock: the seed orders are dated relative to it. */
export const NOW = new Date("2026-11-30T12:00:00Z");

export const IVAN = { id: "ivan", email: "ivan@example.com", name: "Ivan Kovalenko" };
export const OLHA = { id: "olha", email: "olha@example.com", name: "Olha Shevchenko" };
export const PETRO = { id: "petro", email: "petro@example.com", name: "Petro Melnyk" };

export const session = (user: typeof IVAN, threadId = "t1"): Session => ({ threadId, user });

type Stores = AgentDeps["stores"];
let cachedStores: Promise<Stores> | undefined;

/** Vector stores over the real catalog and knowledge base, built once per test process. */
function testStores(domain: Domain): Promise<Stores> {
  cachedStores ??= (async () => {
    const embeddings = new HashEmbeddings();
    return {
      products: await MemoryVectorStore.fromDocuments(buildProductDocuments(domain.catalog), embeddings),
      policy: await MemoryVectorStore.fromDocuments(await buildPolicyDocuments(settings.paths.knowledge), embeddings),
    };
  })();
  return cachedStores;
}

export interface HarnessOptions {
  /** What the fake classifier returns for every message. */
  intent?: Intent;
  language?: string;
  searchQuery?: string;
  /** Scripted answers of the customer-facing model. */
  agent?: FakeModel;
  translator?: FakeModel;
  /** Replaces the fake classifier entirely, e.g. with a failing one. */
  classifier?: BaseChatModel;
}

export interface Harness {
  chat: ChatService;
  graph: SupportGraph;
  deps: AgentDeps;
  domain: Domain;
  records: RecordStore;
  logs: LogEntry[];
  models: { classifier: BaseChatModel; agent: FakeModel; translator: FakeModel };
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const records = createMemoryStore();
  const domain = createDomain(records, () => NOW);
  const { sink, entries } = memorySink();
  const logger = createLogger({ level: "debug", sinks: [sink] });

  const models = {
    classifier:
      options.classifier ??
      fakeModel().structuredResponse({
        intent: options.intent ?? "other",
        language: options.language ?? "en",
        searchQuery: options.searchQuery ?? "",
      }),
    agent: options.agent ?? fakeModel(),
    // Without scripted answers the translator fails and fixed replies stay in English.
    translator: options.translator ?? fakeModel(),
  };

  const deps: AgentDeps = {
    models,
    stores: await testStores(domain),
    catalog: domain.catalog,
    orders: domain.orders,
    approvals: domain.approvals,
    tickets: domain.tickets,
    checkpointer: new MemorySaver(),
    logger,
    now: () => NOW,
  };
  const graph = createSupportGraph(deps);

  return { chat: createChatService({ graph, translator: models.translator, logger }), graph, deps, domain, records, logs: entries, models };
}

/** A classifier whose structured call always throws. */
export function failingClassifier(error: Error): BaseChatModel {
  return {
    withStructuredOutput: () =>
      RunnableLambda.from(async () => {
        throw error;
      }),
  } as unknown as BaseChatModel;
}

/** A classifier that fails the given number of times and then answers. */
export function flakyClassifier(failures: number, intent: Intent): BaseChatModel {
  let calls = 0;
  return {
    withStructuredOutput: () =>
      RunnableLambda.from(async () => {
        calls += 1;
        if (calls <= failures) throw new Error("Could not parse response content as the length limit was reached");
        return { intent, language: "en", searchQuery: "" };
      }),
  } as unknown as BaseChatModel;
}

/** A classifier that answers with the given intents in order (the last one repeats) and counts its calls. */
export function scriptedClassifier(intents: [Intent, ...Intent[]], language = "en"): { model: BaseChatModel; calls: () => number } {
  let calls = 0;
  const model = {
    withStructuredOutput: () =>
      RunnableLambda.from(async () => {
        const intent = intents[Math.min(calls, intents.length - 1)];
        calls += 1;
        return { intent, language, searchQuery: "" };
      }),
  } as unknown as BaseChatModel;
  return { model, calls: () => calls };
}

/** Messages the fake model received on its n-th call (zero-based). */
export function messagesOfCall(model: FakeModel, n: number): BaseMessage[] {
  const call = model.calls[n];
  if (!call) throw new Error(`The model was called only ${model.calls.length} time(s)`);
  return call.messages;
}

/** Log entries with the given event name. */
export function logged(harness: Harness, event: string): LogEntry[] {
  return harness.logs.filter((entry) => entry.event === event);
}
