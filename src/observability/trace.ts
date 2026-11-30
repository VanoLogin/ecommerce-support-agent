/** Per-turn trace: records tool calls and model usage through LangChain callbacks. */
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { Serialized } from "@langchain/core/load/serializable";
import { AIMessage } from "@langchain/core/messages";
import type { ChatGeneration, LLMResult } from "@langchain/core/outputs";
import type { Logger } from "./logger.js";
import { truncate } from "./redact.js";

export interface ToolCallRecord {
  name: string;
  args: unknown;
  ok: boolean;
  durationMs: number;
  error?: string;
}

export interface ModelUsage {
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
}

interface RunningTool {
  name: string;
  args: unknown;
  startedAt: number;
}

function parseArgs(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return input;
  }
}

export class TurnTrace extends BaseCallbackHandler {
  name = "turn_trace";
  /** Handlers run inline so the trace is complete when the turn ends. */
  awaitHandlers = true;

  readonly toolCalls: ToolCallRecord[] = [];
  readonly usage: ModelUsage = { modelCalls: 0, inputTokens: 0, outputTokens: 0 };
  /** Graph nodes in the order they ran. */
  readonly nodes: string[] = [];

  private readonly running = new Map<string, RunningTool>();
  /** Ids of the tool calls that actually started. */
  private readonly started = new Set<string>();

  constructor(private readonly logger: Logger) {
    super();
  }

  recordNode(node: string): void {
    this.nodes.push(node);
  }

  /** Records a call that failed before the tool ran, e.g. arguments that do not match its schema. */
  recordRejectedCall(call: { id: string | undefined; name: string; args: unknown; error: string }): void {
    if (call.id && this.started.has(call.id)) return;
    this.push({ name: call.name, args: call.args, ok: false, durationMs: 0, error: truncate(call.error) });
  }

  handleToolStart(
    _tool: Serialized,
    input: string,
    runId: string,
    _parentRunId?: string,
    _tags?: string[],
    _metadata?: Record<string, unknown>,
    runName?: string,
    toolCallId?: string,
  ): void {
    if (toolCallId) this.started.add(toolCallId);
    this.running.set(runId, { name: runName ?? "tool", args: parseArgs(input), startedAt: Date.now() });
  }

  handleToolEnd(_output: unknown, runId: string): void {
    this.finishTool(runId);
  }

  handleToolError(error: Error, runId: string): void {
    this.finishTool(runId, error.message);
  }

  handleLLMEnd(output: LLMResult): void {
    this.usage.modelCalls += 1;
    const message = (output.generations[0]?.[0] as ChatGeneration | undefined)?.message;
    const usage = message && AIMessage.isInstance(message) ? message.usage_metadata : undefined;
    this.usage.inputTokens += usage?.input_tokens ?? 0;
    this.usage.outputTokens += usage?.output_tokens ?? 0;
  }

  private finishTool(runId: string, error?: string): void {
    const tool = this.running.get(runId);
    if (!tool) return;
    this.running.delete(runId);

    const record: ToolCallRecord = { name: tool.name, args: tool.args, ok: error === undefined, durationMs: Date.now() - tool.startedAt };
    if (error !== undefined) record.error = truncate(error);
    this.push(record);
  }

  private push(record: ToolCallRecord): void {
    this.toolCalls.push(record);
    this.logger.info("tool.called", {
      tool: record.name,
      args: record.args,
      ok: record.ok,
      durationMs: record.durationMs,
      ...(record.error ? { error: record.error } : {}),
    });
  }
}
