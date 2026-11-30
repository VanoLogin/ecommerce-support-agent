/** Knowledge-base search over store policies (FAQ, warranty). */
import * as z from "zod";
import { tool } from "langchain";
import { settings } from "../../config/settings.js";
import type { AgentDeps } from "../deps.js";

export interface KnowledgeHit {
  source: string;
  title: string;
  text: string;
}

export function createKnowledgeTool(deps: Pick<AgentDeps, "stores">) {
  return tool(
    async ({ query }): Promise<KnowledgeHit[]> => {
      const hits = await deps.stores.policy.similaritySearch(query, settings.retrieval.policyK);
      return hits.map((hit) => ({
        source: String(hit.metadata.source ?? "unknown"),
        title: String(hit.metadata.title ?? ""),
        text: hit.pageContent,
      }));
    },
    {
      name: "search_knowledge_base",
      description: "Semantic search over the store's policy documents: delivery, payment, returns, warranty, cancellation, discounts.",
      schema: z.object({ query: z.string().describe("What to look up, in English") }),
    },
  );
}
