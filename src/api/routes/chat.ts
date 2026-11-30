/** Customer chat: JSON turn, streamed turn, history and the customer's own requests. */
import { randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { replies } from "../../agent/replies.js";
import type { Session, TurnInput } from "../../app/chat-service.js";
import { errorFields } from "../../observability/logger.js";
import type { AppEnv, AppServices } from "../context.js";
import { requireUser } from "../middleware/auth.js";
import { ChatBody, describeIssues, ThreadId } from "../schemas.js";

export function chatRoutes(services: AppServices): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", requireUser({ secret: services.sessionSecret, users: services.users, role: "customer" }));

  /** Body of the 503 response sent while the assistant cannot run. */
  const unavailable = () => ({
    outcome: "unavailable",
    reason: services.status.available ? "unknown" : services.status.reason,
    summary: replies.unavailable(),
  });

  const sessionOf = (c: Context<AppEnv>, threadId: string): Session => {
    const user = c.get("user");
    return { threadId, user: { id: user.id, email: user.email, name: user.name } };
  };

  /** Validates the body and turns it into a session and a turn input. */
  async function parse(c: Context<AppEnv>): Promise<{ session: Session; input: TurnInput } | { details: string[] }> {
    const body = ChatBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return { details: describeIssues(body.error) };
    const { threadId, message, confirm } = body.data;
    const input: TurnInput = message !== undefined ? { message } : { confirm: confirm === true };
    return { session: sessionOf(c, threadId ?? randomUUID()), input };
  }

  app.post("/", async (c) => {
    if (!services.chat) return c.json(unavailable(), 503);
    const parsed = await parse(c);
    if ("details" in parsed) return c.json({ error: "invalid_request", details: parsed.details }, 400);
    const result = await services.chat.run(parsed.input, parsed.session);
    return c.json(result, result.outcome === "unavailable" ? 503 : 200);
  });

  app.post("/stream", async (c) => {
    const chat = services.chat;
    if (!chat) return c.json(unavailable(), 503);
    const parsed = await parse(c);
    if ("details" in parsed) return c.json({ error: "invalid_request", details: parsed.details }, 400);

    return streamSSE(
      c,
      async (stream) => {
        await stream.writeSSE({ event: "start", data: JSON.stringify({ threadId: parsed.session.threadId }) });
        for await (const event of chat.stream(parsed.input, parsed.session)) {
          if (stream.aborted) break;
          await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
        }
      },
      async (error, stream) => {
        services.logger.error("chat.stream_failed", errorFields(error));
        await stream.writeSSE({ event: "error", data: JSON.stringify({ message: replies.unavailable() }) });
      },
    );
  });

  app.get("/history/:threadId", async (c) => {
    if (!services.chat) return c.json(unavailable(), 503);
    const threadId = ThreadId.safeParse(c.req.param("threadId"));
    if (!threadId.success) return c.json({ error: "invalid_request", details: describeIssues(threadId.error) }, 400);
    return c.json({ messages: await services.chat.history(sessionOf(c, threadId.data)) });
  });

  app.get("/requests", async (c) => {
    const requests = await services.approvals.list({ customerEmail: c.get("user").email });
    return c.json({
      requests: requests.map(({ id, type, orderId, status, createdAt, decidedAt, comment }) => ({
        id,
        type,
        orderId,
        status,
        createdAt,
        decidedAt,
        comment,
      })),
    });
  });

  return app;
}
