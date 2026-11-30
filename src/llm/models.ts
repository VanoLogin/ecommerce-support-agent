/** Chat and embedding model factories. OpenRouter exposes an OpenAI-compatible API. */
import { ChatOpenAI, OpenAIEmbeddings } from "@langchain/openai";
import { settings } from "../config/settings.js";

export interface ProviderOptions {
  apiKey: string;
  baseUrl: string;
}

/** Deterministic chat model with bounded retries and a request timeout. */
export function createChatModel(provider: ProviderOptions, model: string, options: { maxTokens?: number } = {}): ChatOpenAI {
  return new ChatOpenAI({
    model,
    temperature: 0,
    apiKey: provider.apiKey,
    maxRetries: settings.llm.maxRetries,
    timeout: settings.llm.timeoutMs,
    maxTokens: options.maxTokens,
    configuration: { baseURL: provider.baseUrl },
  });
}

/** Embedding model used for the product catalog and the knowledge base. */
export function createEmbeddings(provider: ProviderOptions, model: string): OpenAIEmbeddings {
  return new OpenAIEmbeddings({
    model,
    apiKey: provider.apiKey,
    maxRetries: settings.llm.maxRetries,
    timeout: settings.llm.timeoutMs,
    configuration: { baseURL: provider.baseUrl },
  });
}
