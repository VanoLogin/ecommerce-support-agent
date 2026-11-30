/** Application settings: shop identity, file locations, models and limits. */
import path from "node:path";
import { env, projectRoot } from "./env.js";

const dataDir = path.resolve(projectRoot, env.DATA_DIR ?? "var");

export const settings = {
  shop: {
    name: "LOGiN_net",
    supportEmail: "support@login-net.example",
    supportHours: "daily 9:00-21:00",
  },

  paths: {
    products: path.join(projectRoot, "data/products.json"),
    orders: path.join(projectRoot, "data/orders.json"),
    customers: path.join(projectRoot, "data/customers.json"),
    knowledge: path.join(projectRoot, "data/knowledge"),
    public: path.join(projectRoot, "public"),
    records: path.join(dataDir, "records"),
    vectors: path.join(dataDir, "vectors"),
    logFile: path.join(dataDir, "logs/agent.jsonl"),
    checkpoints: path.join(dataDir, "checkpoints.sqlite"),
  },

  models: {
    agent: env.AGENT_MODEL,
    classifier: env.CLASSIFIER_MODEL,
    embedding: env.EMBEDDING_MODEL,
  },

  llm: {
    maxRetries: 2,
    timeoutMs: 30_000,
  },

  retrieval: {
    productsK: 4,
    policyK: 4,
  },

  limits: {
    messageMaxChars: 2000,
    /** How many recent messages the models see. */
    historyWindow: 10,
    recursionLimit: 30,
    /** Upper bound of model calls per agent run. */
    modelCallsPerRun: 6,
    turnTimeoutMs: 90_000,
  },

  returns: {
    windowDays: 14,
  },

  auth: {
    tokenTtlSeconds: 12 * 60 * 60,
  },

  qdrant: {
    url: env.QDRANT_URL,
    collectionPrefix: "login_net",
  },

  server: {
    port: env.PORT,
  },
} as const;
