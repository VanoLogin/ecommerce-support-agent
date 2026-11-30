import { describe, expect, it } from "vitest";
import { createApp } from "../../src/api/app.js";
import { createLogger, memorySink } from "../../src/observability/logger.js";
import { createServices } from "../../src/runtime.js";

describe("startup without an API key", () => {
  it("does not crash: it logs the reason and serves an unavailable assistant", async () => {
    const { sink, entries } = memorySink();
    const services = await createServices(createLogger({ level: "info", sinks: [sink] }), {
      apiKey: undefined,
      sessionSecret: "a-test-secret-of-enough-length",
    });

    expect(services.chat).toBeNull();
    expect(services.status).toEqual({ available: false, reason: "missing_api_key" });
    expect(entries).toEqual([
      expect.objectContaining({
        level: "error",
        event: "startup.assistant_unavailable",
        reason: "missing_api_key",
        hint: expect.stringContaining("OPENROUTER_API_KEY"),
      }),
    ]);

    // The rest of the application keeps working: health reports the state and sign-in succeeds.
    const app = createApp(services);
    expect((await app.request("/health")).status).toBe(503);
    const signIn = await app.request("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "ivan@example.com", password: "ivan123" }),
    });
    expect(signIn.status).toBe(200);
  });

  it("warns when the session secret is generated instead of configured", async () => {
    const { sink, entries } = memorySink();
    await createServices(createLogger({ level: "info", sinks: [sink] }), { apiKey: undefined, sessionSecret: undefined });
    expect(entries.map((entry) => entry.event)).toEqual(["startup.session_secret_generated", "startup.assistant_unavailable"]);
  });
});
