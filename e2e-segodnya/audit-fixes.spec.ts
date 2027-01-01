import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page, baseURL }) => {
  const local = new URL(baseURL!).origin;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== local) return route.abort();
    if (url.pathname === "/release.json") return route.fulfill({ status: 404 });
    return route.continue();
  });
});

for (const width of [320, 360, 390, 412, 1280]) {
  test(`plan stays before downloads and keyboard stays in task editor at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 700 });
    await page.goto("/");
    const quick = page.locator("#todayQuick");
    const promo = page.locator(".web-download-welcome");
    await expect(promo).toBeVisible();
    await expect(quick).toBeInViewport();
    expect((await quick.boundingBox())!.y).toBeLessThan((await promo.boundingBox())!.y);
    const trigger = page.locator('[data-new="today"]');
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Новое дело" });
    await expect(dialog).toBeVisible();
    await expect(page.locator("#editTitle")).toBeFocused();
    for (const key of ["Tab", "Shift+Tab"]) {
      for (let step = 0; step < 26; step++) {
        await page.keyboard.press(key);
        expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
      }
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    await page.keyboard.press("Enter");
    await page.locator("#editTitle").fill("QA - черновик");
    await page.keyboard.press("Escape");
    const draft = page.getByRole("dialog", { name: "Сохранить изменения?" });
    await expect(draft).toBeVisible();
    await page.locator("#keepTaskDraft").click();
    await expect(dialog).toBeVisible();
    await expect(page.locator("#editTitle")).toHaveValue("QA - черновик");
    await page.keyboard.press("Escape");
    await page.locator("#discardTaskDraft").click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(page.getByText("QA - черновик", { exact: true })).toHaveCount(0);
  });
}

test("settings explain that merging a copy will not resurrect deleted tasks", async ({ page }) => {
  await page.goto("/");
  await page.locator("#settingsBtn").click();
  await page.getByText("Данные и копии", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Объединить дела с локальной копией" })).toBeVisible();
  await expect(page.getByText("Удалённые дела не возвращаются.", { exact: false })).toBeVisible();
});

test("the last timer duration stays highlighted without starting a session", async ({ page }) => {
  await page.goto("/");
  await page.locator('.rail [data-view="focus"]').click();
  const focus = page.locator("#focusView");
  await expect(focus.getByRole("button", { name: "25 мин", exact: true })).toHaveAttribute("aria-pressed", "true");
  await focus.getByRole("button", { name: "10 мин", exact: true }).click();
  await page.reload();
  await page.locator('.rail [data-view="focus"]').click();
  await expect(focus.getByRole("button", { name: "10 мин", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(focus.getByRole("button", { name: "Начать", exact: true })).toBeVisible();
  await expect(focus.locator("output")).toHaveText("10:00");
});

test("deleting a task from the modal still uses the confirmation and restores keyboard access", async ({ page }) => {
  await page.goto("/");
  await page.locator("#todayQuick").fill("QA - удалить только эту запись");
  await page.locator("#todayQuick").press("Enter");
  await page.locator('.task').filter({ hasText: "QA - удалить только эту запись" }).locator(".task-more summary").click();
  await page.locator('.task').filter({ hasText: "QA - удалить только эту запись" }).locator('[data-action="edit"]').click();
  await page.locator("#deleteTask").click();
  const confirmation = page.getByRole("dialog").filter({ hasText: "QA - удалить только эту запись" });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.locator("#taskModal")).toBeHidden();
  await expect(page.locator('.task').filter({ hasText: "QA - удалить только эту запись" })).toHaveCount(0);
});
