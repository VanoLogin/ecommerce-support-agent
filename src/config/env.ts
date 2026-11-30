/**
 * Environment variables: loaded from `.env` when present and validated once.
 * A missing API key is not an error here; the server reports it at startup.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod";

/** Absolute path of the repository root. */
export const projectRoot = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

const EnvSchema = z.object({
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_BASE_URL: z.url().default("https://openrouter.ai/api/v1"),
  AGENT_MODEL: z.string().default("anthropic/claude-haiku-5.5"),
  CLASSIFIER_MODEL: z.string().default("anthropic/claude-haiku-5.5"),
  EMBEDDING_MODEL: z.string().default("openai/text-embedding-3-small"),
  QDRANT_URL: z.url().optional(),
  SESSION_SECRET: z.string().min(16, "must be at least 16 characters").optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),
  DATA_DIR: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

/** Copies `.env` into process.env; variables that are already set win. */
function loadEnvFile(): void {
  if (process.env.SKIP_ENV_FILE) return;
  const file = path.join(projectRoot, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

/** Validates raw environment values; empty strings count as unset. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value.trim() !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}\nSee .env.example.`);
  }
  return parsed.data;
}

loadEnvFile();

export const env: Env = parseEnv(process.env);
