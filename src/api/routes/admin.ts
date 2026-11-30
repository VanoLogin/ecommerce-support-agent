/** Administrator API: review approval requests and see escalated tickets. */
import { Hono } from "hono";
import { ApprovalError } from "../../domain/approvals.js";
import type { AppEnv, AppServices } from "../context.js";
import { requireUser } from "../middleware/auth.js";
import { DecisionBody, describeIssues } from "../schemas.js";

const STATUSES = ["pending", "approved", "rejected", "failed"] as const;
type Status = (typeof STATUSES)[number];

const isStatus = (value: string | undefined): value is Status => STATUSES.includes(value as Status);

export function adminRoutes(services: AppServices): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", requireUser({ secret: services.sessionSecret, users: services.users, role: "admin" }));

  app.get("/approvals", async (c) => {
    const status = c.req.query("status");
    if (status !== undefined && !isStatus(status))
      return c.json({ error: "invalid_request", details: [`status must be one of: ${STATUSES.join(", ")}`] }, 400);
    return c.json({ approvals: await services.approvals.list(status ? { status } : {}) });
  });

  app.post("/approvals/:id/decision", async (c) => {
    const body = DecisionBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request", details: describeIssues(body.error) }, 400);

    const admin = c.get("user");
    try {
      const request = await services.approvals.decide(c.req.param("id"), { ...body.data, decidedBy: admin.id });
      services.logger.info("approval.decided", {
        approvalId: request.id,
        status: request.status,
        decidedBy: admin.id,
        orderId: request.orderId,
        resultNote: request.resultNote ?? null,
      });
      // The customer learns about the decision in the conversation the request came from.
      if (services.chat) await services.chat.postDecision(request);
      else services.logger.warn("approval.notify_skipped", { approvalId: request.id, reason: "assistant_unavailable" });
      return c.json({ approval: request });
    } catch (error) {
      if (error instanceof ApprovalError) return c.json({ error: error.code }, error.code === "not_found" ? 404 : 409);
      throw error;
    }
  });

  app.get("/tickets", async (c) => c.json({ tickets: await services.tickets.list() }));

  return app;
}
