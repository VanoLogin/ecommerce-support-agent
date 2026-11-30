/** Builds the HTTP application. Has no side effects, so tests can create it with fake services. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { settings } from "../config/settings.js";
import { errorFields } from "../observability/logger.js";
import type { AppEnv, AppServices } from "./context.js";
import { adminRoutes } from "./routes/admin.js";
import { authRoutes } from "./routes/auth.js";
import { chatRoutes } from "./routes/chat.js";

/** Static files are limited to plain names with these extensions, so a request cannot leave the assets folder. */
const ASSET_NAME = /^[a-z0-9-]+\.(css|js)$/;
const ASSET_TYPES: Record<string, string> = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8" };
/** No request of this API needs more than a short JSON body. */
const MAX_BODY_BYTES = 32 * 1024;

async function page(name: string): Promise<string> {
  return readFile(path.join(settings.paths.public, name), "utf8");
}

export function createApp(services: AppServices): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // Scripts and styles load only from this origin: injected markup cannot run code in the chat or admin page.
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'self'"], objectSrc: ["'none'"], baseUri: ["'self'"], frameAncestors: ["'none'"] },
    }),
  );

  app.use("*", bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: "payload_too_large" }, 413) }));

  app.onError((error, c) => {
    services.logger.error("http.unhandled_error", { path: c.req.path, ...errorFields(error) });
    return c.json({ error: "internal_error" }, 500);
  });
  app.notFound((c) => c.json({ error: "not_found" }, 404));

  app.get("/health", (c) => {
    const { status } = services;
    return status.available ? c.json({ ok: true, ...status }) : c.json({ ok: false, ...status }, 503);
  });

  app.route("/auth", authRoutes(services));
  app.route("/chat", chatRoutes(services));
  app.route("/admin/api", adminRoutes(services));

  // Browsers always ask for an icon; answer quietly instead of with a 404.
  app.get("/favicon.ico", (c) => c.body(null, 204));
  app.get("/", async (c) => c.html(await page("chat.html")));
  app.get("/admin", async (c) => c.html(await page("admin.html")));
  app.get("/assets/:file", async (c) => {
    const file = c.req.param("file");
    if (!ASSET_NAME.test(file)) return c.json({ error: "not_found" }, 404);
    try {
      const body = await readFile(path.join(settings.paths.public, "assets", file), "utf8");
      return c.body(body, 200, { "content-type": ASSET_TYPES[path.extname(file).slice(1)] ?? "text/plain" });
    } catch {
      return c.json({ error: "not_found" }, 404);
    }
  });

  return app;
}
