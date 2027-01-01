import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/core/sync/restoreProtocol.emulator.integration.test.ts", "src/core/sync/restoreProtocol.test.ts"],
    environment: "node",
    maxWorkers: 1,
    testTimeout: 30_000,
    hookTimeout: 20_000,
  },
});
