/** Sign-in and session info. */
import { Hono } from "hono";
import { maskEmail } from "../../observability/redact.js";
import type { AppEnv, AppServices } from "../context.js";
import { issueToken, requireUser } from "../middleware/auth.js";
import { describeIssues, LoginBody } from "../schemas.js";

export function authRoutes(services: AppServices): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post("/login", async (c) => {
    const body = LoginBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request", details: describeIssues(body.error) }, 400);

    const user = services.users.authenticate(body.data.email, body.data.password);
    if (!user) {
      services.logger.warn("auth.login_failed", { email: maskEmail(body.data.email) });
      return c.json({ error: "invalid_credentials" }, 401);
    }
    services.logger.info("auth.login", { userId: user.id, role: user.role });
    return c.json({ token: await issueToken(user, services.sessionSecret), user });
  });

  app.get("/me", requireUser({ secret: services.sessionSecret, users: services.users }), (c) => c.json({ user: c.get("user") }));

  return app;
}
