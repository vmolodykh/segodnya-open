import { defineConfig, devices } from "@playwright/test";
const executablePath = process.env.SEGODNYA_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: "./e2e-auth",
  fullyParallel: false,
  reporter: "list",
  use: { ...(executablePath ? { launchOptions: { executablePath } } : {}), baseURL: "http://127.0.0.1:4174", ...devices["Desktop Chrome"] },
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 4174 --strictPort --outDir dist-auth-test",
    url: "http://127.0.0.1:4174",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
