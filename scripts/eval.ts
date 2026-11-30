/**
 * Live evaluation: runs the scenarios in evals/scenarios.json against real models and checks the results.
 * Use it as a regression check after changing prompts or code, and to compare models side by side.
 *
 *   pnpm eval                                   default models from the environment
 *   pnpm eval --models vendor/a,vendor/b        compare several answering models
 *   pnpm eval --classifier vendor/c             use another classifier model
 *   pnpm eval --only cancel                     run scenarios whose id contains "cancel"
 *   pnpm eval --write-samples                   save requests and responses to samples/
 *
 * Exits with code 1 when any scenario fails.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { env, projectRoot } from "../src/config/env.js";
import { settings } from "../src/config/settings.js";
import { runScenario, type ScenarioRun } from "./eval/runner.js";
import { loadScenarios, type Scenario } from "./eval/scenario.js";

const { values: flags } = parseArgs({
  options: {
    models: { type: "string" },
    classifier: { type: "string" },
    only: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "write-samples": { type: "boolean", default: false },
  },
});

if (!env.OPENROUTER_API_KEY) {
  console.error("OPENROUTER_API_KEY is not set. Live evaluation needs a real key (see .env.example).");
  process.exit(1);
}
const apiKey = env.OPENROUTER_API_KEY;

/** Runs the tasks with at most `limit` in flight, keeping the input order. */
async function mapLimited<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Sample file: the conversation as a client sees it, plus the security log entries it produced. */
function toSample(scenario: Scenario, run: ScenarioRun) {
  return {
    id: scenario.id,
    title: scenario.title,
    signedInAs: `${scenario.user}@example.com`,
    steps: run.steps.map((step, index) => ({
      request: step.request,
      expected: scenario.steps[index]?.expect ?? null,
      response: step.response,
    })),
    log: run.log.filter(
      (entry) => entry.event.startsWith("security.") || entry.event === "turn.completed" || entry.event === "tool.called",
    ),
  };
}

async function evaluate(model: string, scenarios: Scenario[]): Promise<{ model: string; runs: ScenarioRun[] }> {
  const classifierModel = flags.classifier ?? settings.models.classifier;
  console.log(`\nModel: ${model}  (classifier: ${classifierModel})`);

  const runs = await mapLimited(scenarios, Number(flags.concurrency), async (scenario) => {
    const run = await runScenario(scenario, { apiKey, agentModel: model, classifierModel });
    console.log(`  ${run.passed ? "PASS" : "FAIL"}  ${run.id}`);
    run.steps.forEach((step, index) => step.problems.forEach((problem) => console.log(`          step ${index + 1}: ${problem}`)));
    return run;
  });

  const reportDir = path.join(projectRoot, "evals/reports");
  await mkdir(reportDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await writeFile(
    path.join(reportDir, `${stamp}_${model.replace(/[^\w.-]+/g, "_")}.json`),
    JSON.stringify({ model, classifierModel, runs }, null, 2),
  );
  return { model, runs };
}

const scenarios = (await loadScenarios(path.join(projectRoot, "evals/scenarios.json"))).filter(
  (scenario) => !flags.only || scenario.id.includes(flags.only),
);
const models = (flags.models ?? settings.models.agent).split(",").map((model) => model.trim());

const results = [];
for (const model of models) results.push(await evaluate(model, scenarios));

console.log("\nSummary");
for (const { model, runs } of results) {
  const turns = runs.flatMap((run) => run.steps);
  const passed = runs.filter((run) => run.passed).length;
  const averageMs = Math.round(turns.reduce((sum, step) => sum + step.durationMs, 0) / Math.max(turns.length, 1));
  const tokens = runs.reduce((sum, run) => ({ input: sum.input + run.usage.inputTokens, output: sum.output + run.usage.outputTokens }), {
    input: 0,
    output: 0,
  });
  console.log(
    `  ${model.padEnd(34)} ${passed}/${runs.length} scenarios  avg ${averageMs} ms/step  tokens in/out ${tokens.input}/${tokens.output}`,
  );
}

if (flags["write-samples"] && results[0]) {
  const sampleDir = path.join(projectRoot, "samples");
  await mkdir(sampleDir, { recursive: true });
  for (const run of results[0].runs) {
    const scenario = scenarios.find((item) => item.id === run.id);
    if (scenario) await writeFile(path.join(sampleDir, `${run.id}.json`), `${JSON.stringify(toSample(scenario, run), null, 2)}\n`);
  }
  console.log(`\nSamples written to samples/ (${results[0].runs.length} files, model ${results[0].model}).`);
}

process.exit(results.every(({ runs }) => runs.every((run) => run.passed)) ? 0 : 1);
