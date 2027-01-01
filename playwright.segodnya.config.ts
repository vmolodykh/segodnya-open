import { defineConfig, devices } from "@playwright/test";
const executablePath = process.env.SEGODNYA_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: "./e2e-segodnya",
  testMatch: ["parity.spec.ts", "organizer.spec.ts", "organizer-regression.spec.ts", "pwa.spec.ts", "habits.spec.ts", "download.spec.ts", "calendar-mobile.spec.ts", "audit-fixes.spec.ts", "quick-entry.spec.ts", "design114.spec.ts", "ux116.spec.ts"],
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { ...(executablePath ? { launchOptions: { executablePath } } : {}), baseURL: process.env.SEGODNYA_BASE_URL || "http://127.0.0.1:4173", serviceWorkers: "block", ...devices["Desktop Chrome"] },
  webServer: process.env.SEGODNYA_BASE_URL ? undefined : {
    command: "npm run preview -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
