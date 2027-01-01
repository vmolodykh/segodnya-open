import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { releaseDefines } from "./scripts/release-constants.mjs";

export default defineConfig({
  define: releaseDefines,
  plugins: [react()],
  test: {
    include: ["src/core/sync/authService.emulator.integration.test.ts"],
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    clearMocks: true,
  },
});
