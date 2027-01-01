import { test, expect, chromium } from "@playwright/test";
import version from "../public/version.json" with { type: "json" };
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

test("installed PWA caches JS and CSS, opens offline and preserves a saved note", async ({ browser, baseURL }) => {
  test.setTimeout(60000);
  const context = await browser.newContext({ serviceWorkers: "allow" });
  await context.route(/firebaseio\.com|firebasedatabase\.app|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|segodnya-reminder-push\..*\.workers\.dev/i, (route) => route.abort());
  const page = await context.newPage();
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    await page.goto(baseURL!); await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const cacheName = `segodnya-v${version.versionName.replaceAll(".", "-")}-b${version.versionCode}`;
    const cached = await page.evaluate(async (name) => (await (await caches.open(name)).keys()).map((request) => request.url), cacheName);
    expect(cached.some((url) => /\/assets\/.*\.js$/.test(url))).toBe(true);
    expect(cached.some((url) => /\/assets\/.*\.css$/.test(url))).toBe(true);
    await page.locator('.rail [data-view="notes"]').click(); await page.locator("#newNote").click();
    await page.locator("#noteBody").fill("Synthetic offline persisted note");
    await expect(page.locator("#noteSaveStatus")).toBeHidden();
    await expect(page.locator("#noteList")).toContainText("Synthetic offline persisted note");
    await page.locator("#closeNote").click(); await context.setOffline(true); await page.reload();
    await page.locator('.rail [data-view="notes"]').click();
    await expect(page.locator("#noteList")).toContainText("Synthetic offline persisted note");
    await expect(page.locator("#headerVersion")).toHaveText(version.versionName);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test("open browser delivers one persistent system notification and prevents duplicates", async ({ baseURL }) => {
  test.setTimeout(60000);
  const profile = await mkdtemp(join(tmpdir(), "segodnya-notification-"));
  if (!resolve(profile).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unsafe test profile path");
  const zone = "Asia/Novosibirsk";
  const dueAt = Date.parse("2026-12-21T00:00:00+07:00");
  const tag = `browser-notification-test:${dueAt}`;
  try {
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      executablePath: process.env.SEGODNYA_CHROMIUM_EXECUTABLE,
      serviceWorkers: "allow",
      timezoneId: zone,
    });
    try {
      await context.route(/firebaseio\.com|firebasedatabase\.app|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|segodnya-reminder-push\..*\.workers\.dev/i, route => route.abort());
      await context.route("**/push-config.json", route => route.fulfill({ json: { enabled: false } }));
      const page = await context.newPage();
      const origin = new URL(baseURL!).origin;
      await context.grantPermissions(["notifications"], { origin });
      // Advance only the page clock. Chromium's Service Worker and notification APIs are real.
      await page.clock.install({ time: dueAt - 90_000 });
      await page.goto(origin);
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.locator('.rail [data-view="reminders"]').click();
      const toggle = page.locator("#enableNotifications");
      await expect(toggle).toHaveAccessibleName("Выключить уведомления");
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      expect(await page.evaluate(() => Notification.permission)).toBe("granted");

      await page.clock.pauseAt(dueAt - 30_000);
      await page.evaluate((zone) => {
        const app = window as unknown as { __segodnyaOrganizer: { repository: { patch(id: string, kind: string, values: Record<string, unknown>): void } } };
        app.__segodnyaOrganizer.repository.patch("browser-notification-test", "reminder", {
          title: "Synthetic browser reminder", enabled: true, deletedAt: 0,
          schedule: { repeat: "once", startDate: "2026-12-21", times: ["00:00"], zone },
        });
      }, zone);
      await expect(page.locator("#reminderList")).toContainText("Synthetic browser reminder");
      const notifications = () => page.evaluate(async () =>
        (await (await navigator.serviceWorker.ready).getNotifications())
          .filter(item => item.body === "Synthetic browser reminder")
          .map(item => item.tag));

      // The live scheduler checks every 15s, not every 5s. Cross a full
      // scheduler period after midnight, independently of its starting phase.
      await page.clock.runFor(29_999);
      expect(await notifications()).toEqual([]);
      await page.clock.runFor(15_001);
      await expect.poll(notifications).toEqual([tag]);

      // Dismiss the delivered system notification without changing reminder settings.
    // The same occurrence must still be suppressed on the next scheduler tick.
    await page.evaluate(async expectedTag => {
      const registration = await navigator.serviceWorker.ready;
      for (const item of await registration.getNotifications({ tag: expectedTag })) item.close();
    }, tag);
    await expect.poll(notifications).toEqual([]);

    // Give the real scheduler another chance while the same occurrence is still due.
      await page.clock.runFor(16_000);
      expect(await page.evaluate(key => localStorage.getItem(key), `segodnya_notification:guest:${tag}`)).toBe("shown");
      expect(await notifications()).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("notification denial displays a reason and does not claim delivery is enabled", async ({ page }) => {
  await page.route(/firebaseio\.com|firebasedatabase\.app|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|segodnya-reminder-push\..*\.workers\.dev/i, route => route.abort());
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => "denied" });
    Notification.requestPermission = async () => "denied";
  });
  await page.goto("/"); await page.locator('.rail [data-view="reminders"]').click(); await page.locator("#enableNotifications").click();
  await expect(page.locator("#notificationStatus")).toContainText("заблокированы");
});

test("web update stays unobtrusive and does not reload a task editor with unsaved text", async ({ page }) => {
  await page.route(/firebaseio\.com|firebasedatabase\.app|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|segodnya-reminder-push\..*\.workers\.dev/i, (route) => route.abort());
  await page.route("**/version.json*", (route) => route.fulfill({ json: { ...version, versionName: "99.0.0", versionCode: version.versionCode + 1 } }));
  await page.goto("/"); await page.locator('.rail [data-view="today"]').click(); await page.locator('[data-new="today"]').click();
  await page.locator("#editTitle").fill("Несохранённый текст задачи");
  await expect(page.locator("#updateBtn")).toBeHidden();
  await expect(page.locator(".release-banner")).toContainText("99.0.0");
  await page.locator(".release-banner").getByRole("button", { name: "Обновить", exact: true }).evaluate((element: HTMLButtonElement) => element.click());
  await expect(page.locator("#editTitle")).toHaveValue("Несохранённый текст задачи");
  await expect(page.locator("#taskModal")).toHaveClass(/show/);
});
