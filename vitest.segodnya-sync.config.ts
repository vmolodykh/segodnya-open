import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/core/sync/rtdbSync.emulator.test.ts", "src/core/sync/rtdbGoogleAuthSync.emulator.integration.test.ts", "src/features/organizer/repository.emulator.test.ts"],
    environment: "node",
    maxWorkers: 2,
    expect: { poll: { timeout: 10000 } },
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
