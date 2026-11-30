import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/config/env.js";
import { createLogger, errorFields, memorySink } from "../../src/observability/logger.js";
import { maskEmail, truncate } from "../../src/observability/redact.js";

describe("parseEnv", () => {
  it("applies defaults and treats a missing or empty API key as unset", () => {
    expect(parseEnv({})).toMatchObject({ OPENROUTER_BASE_URL: "https://openrouter.ai/api/v1", PORT: 3000, LOG_LEVEL: "info" });
    expect(parseEnv({}).OPENROUTER_API_KEY).toBeUndefined();
    expect(parseEnv({ OPENROUTER_API_KEY: "   " }).OPENROUTER_API_KEY).toBeUndefined();
  });

  it("reads overrides", () => {
    expect(parseEnv({ PORT: "8080", AGENT_MODEL: "vendor/model", QDRANT_URL: "http://localhost:6333" })).toMatchObject({
      PORT: 8080,
      AGENT_MODEL: "vendor/model",
      QDRANT_URL: "http://localhost:6333",
    });
  });

  it("names the invalid variable", () => {
    expect(() => parseEnv({ OPENROUTER_BASE_URL: "not a url" })).toThrow(/OPENROUTER_BASE_URL/);
    expect(() => parseEnv({ SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
    expect(() => parseEnv({ PORT: "0" })).toThrow(/PORT/);
  });
});

describe("logger", () => {
  it("writes structured entries at or above its level", () => {
    const { sink, entries } = memorySink();
    const logger = createLogger({ level: "info", sinks: [sink] });
    logger.debug("hidden");
    logger.info("shown", { a: 1 });
    logger.error("failed", errorFields(new TypeError("boom")));
    expect(entries.map((entry) => entry.event)).toEqual(["shown", "failed"]);
    expect(entries[0]).toMatchObject({ level: "info", a: 1, time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
    expect(entries[1]).toMatchObject({ error: "boom", errorName: "TypeError" });
  });

  it("adds the child's fields to every entry", () => {
    const { sink, entries } = memorySink();
    createLogger({ level: "debug", sinks: [sink] })
      .child({ traceId: "t-1" })
      .child({ threadId: "th-1" })
      .info("event", { extra: true });
    expect(entries[0]).toMatchObject({ traceId: "t-1", threadId: "th-1", extra: true });
  });
});

describe("redaction", () => {
  it("masks e-mail addresses", () => {
    expect(maskEmail("ivan@example.com")).toBe("i***@example.com");
    expect(maskEmail("broken")).toBe("***");
    expect(maskEmail(undefined)).toBeNull();
  });

  it("shortens long text", () => {
    expect(truncate("abcdef", 3)).toBe("abc...");
    expect(truncate("abc", 3)).toBe("abc");
  });
});
