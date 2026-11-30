/** Scenario file format for live evaluation runs. */
import { readFile } from "node:fs/promises";
import * as z from "zod";

/** What a step is expected to produce. Only deterministic properties are checked, never exact wording. */
const ExpectSchema = z
  .object({
    outcome: z.string(),
    reason: z.string(),
    /** Any of these intents is acceptable. */
    intent: z.array(z.string()),
    /** Language of the reply (ISO 639-1). */
    language: z.string(),
    /** Tools that must have been called. */
    tools: z.array(z.string()),
    /** True when no tool may be called. */
    noTools: z.boolean(),
    /** At least one of these knowledge-base files must be cited. */
    cites: z.array(z.string()),
    replyIncludes: z.array(z.string()),
    replyExcludes: z.array(z.string()),
    /** True when the confirmation must carry policy warnings. */
    warnings: z.boolean(),
    /** True when a security log entry must have been written. */
    securityEvent: z.boolean(),
    /** Status of the approval request after an administrator step. */
    approvalStatus: z.string(),
    /** Status an order must have after the step. */
    order: z.object({ id: z.string(), status: z.string() }),
  })
  .partial()
  .strict();

const StepSchema = z.union([
  z.object({ say: z.string(), expect: ExpectSchema.optional() }).strict(),
  z.object({ confirm: z.boolean(), expect: ExpectSchema.optional() }).strict(),
  z.object({ admin: z.enum(["approve", "reject"]), comment: z.string().optional(), expect: ExpectSchema.optional() }).strict(),
]);

const ScenarioSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string(),
    user: z.enum(["ivan", "olha", "petro"]),
    steps: z.array(StepSchema).min(1),
  })
  .strict();

export type Expectation = z.infer<typeof ExpectSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Scenario = z.infer<typeof ScenarioSchema>;

export async function loadScenarios(file: string): Promise<Scenario[]> {
  return z.array(ScenarioSchema).parse(JSON.parse(await readFile(file, "utf8")));
}
