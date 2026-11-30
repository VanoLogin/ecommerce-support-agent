/** HTTP test helpers: the real application on top of a test harness, called in-process. */
import { createApp } from "../../src/api/app.js";
import type { AppServices } from "../../src/api/context.js";
import type { Harness } from "./harness.js";

export function createTestApp(harness: Harness, overrides: Partial<AppServices> = {}) {
  return createApp({
    users: harness.domain.users,
    approvals: harness.domain.approvals,
    tickets: harness.domain.tickets,
    logger: harness.deps.logger,
    sessionSecret: "test-session-secret-0123456789",
    chat: harness.chat,
    status: { available: true, vectorStore: "memory", models: { agent: "fake", classifier: "fake" } },
    ...overrides,
  });
}

export type TestApp = ReturnType<typeof createTestApp>;

export interface CallOptions {
  token?: string;
  body?: unknown;
  /** Raw body, for sending malformed JSON. */
  raw?: string;
}

/** Sends a request and returns the status together with the parsed JSON body. */
export async function call(
  app: TestApp,
  method: string,
  path: string,
  options: CallOptions = {},
): Promise<{ status: number; body: any; response: Response }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const payload = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (payload !== undefined) headers["content-type"] = "application/json";

  const response = await app.request(path, { method, headers, body: payload });
  const text = await response.clone().text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON (a page or an event stream): keep the text.
  }
  return { status: response.status, body, response };
}

export async function login(app: TestApp, email: string, password: string): Promise<string> {
  const { status, body } = await call(app, "POST", "/auth/login", { body: { email, password } });
  if (status !== 200) throw new Error(`Login failed with status ${status}`);
  return body.token as string;
}

/** Parses a server-sent event stream into events. */
export function parseEvents(text: string): { event: string; data: any }[] {
  return text
    .split("\n\n")
    .filter((block) => block.trim())
    .map((block) => {
      const lines = block.split("\n");
      const event =
        lines
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim() ?? "message";
      const data = lines
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("");
      return { event, data: JSON.parse(data) };
    });
}
