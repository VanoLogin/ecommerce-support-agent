/**
 * Runs one scenario against the real application with live models.
 * Each scenario gets its own stores, so runs do not affect each other or the local data.
 */
import { MemorySaver } from "@langchain/langgraph";
import { SECURITY_EVENT } from "../../src/agent/guard/security-log.js";
import { createApp } from "../../src/api/app.js";
import type { TurnResult } from "../../src/app/turn-result.js";
import { createLogger, memorySink, type LogEntry } from "../../src/observability/logger.js";
import { createAssistant, createDomain } from "../../src/runtime.js";
import { createMemoryStore } from "../../src/storage/record-store.js";
import { check, type Observation } from "./checks.js";
import type { Scenario, Step } from "./scenario.js";

const PASSWORDS = { ivan: "ivan123", olha: "olha123", petro: "petro123" } as const;
const ADMIN = { email: "admin@login-net.example", password: "admin123" };

export interface RunOptions {
  apiKey: string;
  agentModel: string;
  classifierModel: string;
}

export interface StepRecord {
  request: unknown;
  response: unknown;
  problems: string[];
  durationMs: number;
}

export interface ScenarioRun {
  id: string;
  title: string;
  passed: boolean;
  steps: StepRecord[];
  log: LogEntry[];
  usage: { modelCalls: number; inputTokens: number; outputTokens: number };
}

export async function runScenario(scenario: Scenario, options: RunOptions): Promise<ScenarioRun> {
  const { sink, entries } = memorySink();
  const logger = createLogger({ level: "info", sinks: [sink] });
  const domain = createDomain(createMemoryStore());
  const assistant = await createAssistant(domain, logger, { ...options, checkpointer: new MemorySaver() });
  const app = createApp({
    users: domain.users,
    approvals: domain.approvals,
    tickets: domain.tickets,
    logger,
    sessionSecret: "evaluation-session-secret",
    chat: assistant.chat,
    status: assistant.status,
  });

  async function post(path: string, token: string | undefined, body: unknown): Promise<any> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    const response = await app.request(path, { method: "POST", headers, body: JSON.stringify(body) });
    return response.json();
  }

  const signIn = async (email: string, password: string): Promise<string> =>
    (await post("/auth/login", undefined, { email, password })).token;
  const customer = await signIn(`${scenario.user}@example.com`, PASSWORDS[scenario.user]);
  const admin = await signIn(ADMIN.email, ADMIN.password);

  const threadId = `eval-${scenario.id}`;
  const usage = { modelCalls: 0, inputTokens: 0, outputTokens: 0 };
  let lastApprovalId: string | undefined;

  async function runStep(step: Step): Promise<StepRecord> {
    const startedAt = Date.now();
    const securityBefore = entries.filter((entry) => entry.event === SECURITY_EVENT).length;
    let request: unknown;
    let response: any;
    const seen: Observation = {};

    if ("admin" in step) {
      request = { approved: step.admin === "approve", ...(step.comment ? { comment: step.comment } : {}) };
      response = await post(`/admin/api/approvals/${lastApprovalId ?? "none"}/decision`, admin, request);
      seen.approvalStatus = response.approval?.status;
    } else {
      request = "say" in step ? { threadId, message: step.say } : { threadId, confirm: step.confirm };
      const result: TurnResult = (response = await post("/chat", customer, request));
      lastApprovalId = result.approval?.id ?? lastApprovalId;
      usage.modelCalls += result.usage?.modelCalls ?? 0;
      usage.inputTokens += result.usage?.inputTokens ?? 0;
      usage.outputTokens += result.usage?.outputTokens ?? 0;
      Object.assign(seen, {
        outcome: result.outcome,
        reason: result.reason,
        intent: result.intent,
        language: result.language,
        reply: result.summary,
        tools: result.toolCalls?.map((call) => call.name),
        citedSources: result.citations?.map((citation) => citation.source),
        warnings: result.confirmation?.warnings,
      } satisfies Observation);
    }

    seen.securityEvents = entries.filter((entry) => entry.event === SECURITY_EVENT).length - securityBefore;
    if (step.expect?.order) seen.orderStatus = (await domain.orders.find(step.expect.order.id))?.status;

    return { request, response, problems: step.expect ? check(step.expect, seen) : [], durationMs: Date.now() - startedAt };
  }

  const steps: StepRecord[] = [];
  for (const step of scenario.steps) {
    try {
      steps.push(await runStep(step));
    } catch (error) {
      steps.push({
        request: step,
        response: null,
        problems: [`step failed: ${error instanceof Error ? error.message : String(error)}`],
        durationMs: 0,
      });
    }
  }

  return { id: scenario.id, title: scenario.title, passed: steps.every((step) => step.problems.length === 0), steps, log: entries, usage };
}
