import { expect, test, type Page } from "@playwright/test";

const release = (versionName: string) => ({
  versionName, versionCode: 150, packageName: "com.segodnya.app",
  androidApkUrl: `https://downloads.segodnya.example/downloads/segodnya-android-${versionName}.apk`,
  androidApkSize: 4, androidApkSha256: "a".repeat(64), signerSha256: "b".repeat(64),
});
async function fixture(page: Page) {
  let current: unknown = release("1.1.7"), available = true, requested = 0;
  await page.route("**/release.json?check=*", route => {
    requested++;
    return route.fulfill({ json: current });
  });
  await page.route("https://downloads.segodnya.example/downloads/*.apk", route =>
    route.fulfill({
      status: available ? 200 : 404,
      headers: { "access-control-allow-origin": "*", "content-disposition": "attachment", "content-length": "4" },
      contentType: "application/vnd.android.package-archive",
      body: route.request().method() === "HEAD" ? "" : "test",
    }));
  return {
    update: (value: unknown) => { current = value; },
    offlineApk: () => { available = false; },
    count: () => requested,
  };
}

test("unsigned web visitor downloads from Today, settings and the permanent page", async ({ page }) => {
  const data = await fixture(page);
  await page.goto("/");
  const guest = page.locator(".web-download-welcome");
  await expect(guest.getByRole("button", { name: "Войти через Google" })).toBeVisible();
  await expect(guest.getByRole("button", { name: "Скачать APK", exact: true })).toBeHidden();
  await guest.locator(".guest-android-details > summary").click();
  await expect(guest.getByText(/Версия 1\.1\.7/)).toBeVisible();
  for (const parent of [guest, page.locator(".settings-accordion").filter({ hasText: "Мобильное приложение" })]) {
    if (parent !== guest) {
      await page.locator("#settingsBtn").click();
      await parent.locator("summary").first().click();
      await expect(parent.getByRole("img", { name: /QR-код/ })).toBeVisible();
    }
    const file = page.waitForEvent("download");
    await parent.getByRole("button", { name: "Скачать APK", exact: true }).click();
    expect((await file).url()).toBe(release("1.1.7").androidApkUrl);
  }
  await page.goto("/download");
  await expect(page.getByRole("heading", { name: "Сегодня для Android" })).toBeVisible();
  await expect(page.getByText(/Версия 1\.1\.7/)).toBeVisible();
  data.update(release("1.2.0"));
  const latest = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать приложение для Android" }).click();
  expect((await latest).url()).toBe(release("1.2.0").androidApkUrl);
  await expect(page.getByText(/Версия 1\.2\.0/)).toBeVisible();
  expect(data.count()).toBeGreaterThanOrEqual(6);
});

test("download never falls back to an old manifest or downloads an unavailable APK", async ({ page, context }) => {
  const data = await fixture(page);
  await page.goto("/download");
  const button = page.getByRole("button", { name: "Скачать приложение для Android" });
  await expect(button).toBeEnabled();
  data.offlineApk();
  await button.click();
  await expect(page.getByRole("status")).toContainText("Файл APK сейчас недоступен");
  await expect(button).toBeDisabled();
  data.update({ ...release("1.1.7"), androidApkUrl: release("1.0.0").androidApkUrl });
  await page.getByRole("button", { name: "Проверить снова" }).click();
  await expect(page.getByRole("status")).toContainText("Не удалось проверить актуальную версию");
  await context.setOffline(true);
  await page.unroute("**/release.json?check=*");
  await page.getByRole("button", { name: "Проверить снова" }).click();
  await expect(page.getByRole("status")).toContainText("Не удалось проверить актуальную версию");
  await expect(button).toBeDisabled();
});

test("iOS download page offers the website and no APK action", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    await page.goto(new URL("/download", baseURL).href);
    await expect(page.getByText(/APK предназначен для Android/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Открыть веб-версию" })).toHaveAttribute("href", "/");
    await expect(page.getByRole("button", { name: /Скачать/ })).toHaveCount(0);
  } finally { await context.close(); }
});
