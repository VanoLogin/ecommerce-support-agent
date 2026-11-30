import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    // Tests never need real credentials or a .env file.
    env: { LOG_LEVEL: "silent", SKIP_ENV_FILE: "1" },
  },
});
