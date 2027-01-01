import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { releaseDefines } from "./scripts/release-constants.mjs";

export default defineConfig({
  define: releaseDefines,
  plugins: [react()],
  test: {
    environment: "jsdom",
    maxWorkers: 2,
    include: ["src/**/*.test.{ts,tsx}", "push-server/src/**/*.test.ts"],
    setupFiles: "./src/test/setup.ts",
    clearMocks: true,
    exclude: ["e2e/**", "e2e-auth/**", "e2e-segodnya/**", "node_modules/**", "dist/**", "dist-auth-test/**", "src/core/sync/cloudSyncService.integration.test.ts", "src/core/sync/authService.emulator.integration.test.ts", "src/core/sync/rtdbSync.emulator.test.ts", "src/core/sync/rtdbGoogleAuthSync.emulator.integration.test.ts", "src/core/sync/restoreProtocol.emulator.integration.test.ts", "src/features/organizer/repository.emulator.test.ts"],
  },
});
