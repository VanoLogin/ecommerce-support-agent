/** Process entry point: builds the services and starts the HTTP server. */
import { serve } from "@hono/node-server";
import { createApp } from "./api/app.js";
import { env } from "./config/env.js";
import { settings } from "./config/settings.js";
import { consoleSink, createLogger, fileSink } from "./observability/logger.js";
import { createServices } from "./runtime.js";

const logger = createLogger({ level: env.LOG_LEVEL, sinks: [consoleSink, fileSink(settings.paths.logFile)] });
const services = await createServices(logger);

const server = serve({ fetch: createApp(services).fetch, port: settings.server.port }, (address) => {
  const url = `http://localhost:${address.port}`;
  logger.info("server.started", { url, assistant: services.status });
  // Plain line for whoever runs it by hand; structured logs go to stdout and the log file.
  const state = services.status.available ? "ready" : `UNAVAILABLE (${services.status.reason})`;
  console.error(`\n${settings.shop.name} support assistant: ${url}  |  admin: ${url}/admin  |  assistant: ${state}\n`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    logger.info("server.stopping", { signal });
    server.close(() => process.exit(0));
  });
}
