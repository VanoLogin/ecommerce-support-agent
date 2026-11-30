/**
 * Rebuilds the vector collections from data/products.json and data/knowledge/*.md.
 * The server indexes on its own when the data changes; use this to force a rebuild. Usage: pnpm reindex
 */
import { MemorySaver } from "@langchain/langgraph";
import { env } from "../src/config/env.js";
import { consoleSink, createLogger } from "../src/observability/logger.js";
import { createAssistant, createDomain } from "../src/runtime.js";
import { createMemoryStore } from "../src/storage/record-store.js";

if (!env.OPENROUTER_API_KEY) {
  console.error("OPENROUTER_API_KEY is not set. Copy .env.example to .env and add the key.");
  process.exit(1);
}

const logger = createLogger({ level: env.LOG_LEVEL, sinks: [consoleSink] });
const assistant = await createAssistant(createDomain(createMemoryStore()), logger, {
  apiKey: env.OPENROUTER_API_KEY,
  checkpointer: new MemorySaver(),
  reindex: true,
});
console.log(`Indexed products and policy documents into the ${assistant.status.vectorStore} vector store.`);
