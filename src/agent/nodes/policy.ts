/** Policy answers grounded in the knowledge base: retrieve, then answer with numbered sources. */
import { SystemMessage } from "@langchain/core/messages";
import type { AgentDeps } from "../deps.js";
import { withEscalation } from "../errors.js";
import { lastHumanText, recentMessages } from "../history.js";
import { policyPrompt } from "../prompts/policy.js";
import type { AgentNode, Citation } from "../state.js";
import { createKnowledgeTool, type KnowledgeHit } from "../tools/knowledge.js";

/** Numbers the retrieved sections so the model can cite them as [n]. */
export function formatContext(hits: KnowledgeHit[]): { context: string; citations: Citation[] } {
  const citations = hits.map((hit, index) => ({ n: index + 1, source: hit.source, title: hit.title }));
  const context = hits.map((hit, index) => `[${index + 1}] (${hit.source} > ${hit.title})\n${hit.text}`).join("\n\n");
  return { context, citations };
}

/** Keeps only the sources the answer actually refers to. */
export function citationsUsed(answer: string, citations: Citation[]): Citation[] {
  const used = new Set([...answer.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1])));
  return citations.filter((citation) => used.has(citation.n));
}

export function createPolicyNode(deps: AgentDeps): AgentNode {
  const searchKnowledgeBase = createKnowledgeTool(deps);

  return withEscalation("policy_rag", deps, async (state, config) => {
    const query = state.searchQuery || lastHumanText(state.messages);
    const hits: KnowledgeHit[] = await searchKnowledgeBase.invoke({ query }, config);
    const { context, citations } = formatContext(hits);

    const answer = await deps.models.agent.invoke(
      [new SystemMessage(policyPrompt({ context, language: state.language })), ...recentMessages(state.messages)],
      { ...config, runName: "policy_rag" },
    );
    return { messages: [answer], citations: citationsUsed(answer.text, citations), outcome: "answered" };
  });
}
