import { defineConfig, devices } from "@playwright/test";
const executablePath = process.env.SEGODNYA_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: "./e2e-segodnya",
  testMatch: ["firebase-sync.spec.ts", "organizer-sync.spec.ts"],
  fullyParallel: true,
  workers: 3,
  reporter: "list",
  use: { ...(executablePath ? { launchOptions: { executablePath } } : {}),
    baseURL: "http://127.0.0.1:4174",
    actionTimeout: 15000,
    serviceWorkers: "block",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 4174 --strictPort",
    url: "http://127.0.0.1:4174",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
