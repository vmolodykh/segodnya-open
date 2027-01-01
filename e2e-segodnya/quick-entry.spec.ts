import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
});

function trigger(page: Page) {
  return page.getByRole("button", { name: "Добавить запись", exact: true });
}

function chooser(page: Page) {
  return page.getByRole("dialog", { name: "Добавить запись" });
}

async function choose(page: Page, label: string) {
  await trigger(page).click();
  await expect(chooser(page)).toBeVisible();
  await chooser(page).getByRole("button", { name: label, exact: true }).click();
  await expect(chooser(page)).toBeHidden();
}

test.describe("quick entry at 320 CSS px", () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });

  test("routes to the existing task, event, note and reminder editors", async ({ page }, testInfo) => {
    await page.goto("/");
    await expect(trigger(page)).toBeVisible();
    const box = await trigger(page).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    await page.screenshot({ path: testInfo.outputPath("quick-entry-320-today.png") });
    await trigger(page).tap();
    await expect(chooser(page)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("quick-entry-320-menu.png") });
    await chooser(page).getByRole("button", { name: "Отмена", exact: true }).tap();
    const today = page.locator('.mobile-nav [data-view="today"]');
    const direct = page.locator("#todayQuick");
    await direct.fill("QA: быстрый ввод напрямую");
    await direct.press("Enter");
    await expect(page.getByText("QA: быстрый ввод напрямую", { exact: true })).toBeVisible();

    await direct.fill("QA: отдельный незаконченный ввод");
    await choose(page, "Дело");
    await expect(page.locator("#taskModal")).toBeVisible();
    await expect(page.locator("#editTitle")).toHaveValue("");
    await page.locator("#editTitle").fill("QA: дело из меню");
    await page.locator("#taskForm").getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(page.getByText("QA: дело из меню", { exact: true })).toBeVisible();
    await expect(direct).toHaveValue("QA: отдельный незаконченный ввод");

    await choose(page, "Событие");
    await expect(page.locator("#calendarEventDialog")).toBeVisible();
    await page.locator("#eventTitle").fill("QA: событие из меню");
    await page.locator("#calendarEventForm").getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(page.locator("#calendarAgenda").getByText("QA: событие из меню", { exact: true })).toBeVisible();
    await today.click();

    await choose(page, "Заметка");
    await expect(page.locator("#noteEditor")).toBeVisible();
    await expect(page.locator("#noteSavedLocally")).toBeEmpty();
    await page.locator("#noteTitle").fill("QA: заметка из меню");
    await expect(page.locator("#noteSavedLocally")).toHaveText("Сохранено на устройстве");
    await page.locator("#saveNoteTop").click();
    await expect(page.locator("#notesView").getByText("QA: заметка из меню", { exact: true })).toBeVisible();
    await today.click();

    await choose(page, "Напоминание");
    const reminder = page.locator("#reminderTitle");
    await expect(reminder).toBeFocused();
    await reminder.fill("QA: черновик напоминания");
    await today.click();
    await choose(page, "Напоминание");
    await expect(reminder).toBeFocused();
    await expect(reminder).toHaveValue("QA: черновик напоминания");
  });

  test("is reachable and scrollable in a short visual viewport", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 320 });
    await page.goto("/");
    await trigger(page).tap();
    const dialog = chooser(page);
    await expect(dialog).toBeVisible();
    const geometry = await dialog.evaluate((el) => ({ body: el.getBoundingClientRect().toJSON(), viewport: window.visualViewport!.height, overflow: el.scrollHeight > el.clientHeight }));
    expect(geometry.overflow).toBe(true);
    expect(geometry.body.width).toBeLessThanOrEqual(320);
    expect(geometry.body.bottom).toBeLessThanOrEqual(geometry.viewport + 1);
    await dialog.getByRole("button", { name: "Отмена", exact: true }).tap();
    await expect(dialog).toBeHidden();
  });
});

test("keeps keyboard focus in the chooser and returns focus on cancel", async ({ page }) => {
  await page.goto("/");
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await expect(chooser(page).getByRole("button", { name: "Дело", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(chooser(page).getByRole("button", { name: "Событие", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chooser(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();
  await expect(page.locator("#taskModal")).toBeHidden();
});


test("does not claim that a note was saved when IndexedDB rejects the edit", async ({ page }) => {
  const title = "QA: проверка отказа IndexedDB";
  await page.addInitScript((failedTitle) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record: unknown, key?: IDBValidKey) {
      if (record && typeof record === "object" && "value" in record && typeof record.value === "string" && record.value.includes(failedTitle))
        throw new DOMException("Synthetic write failure", "QuotaExceededError");
      return put.call(this, record, key);
    };
  }, title);
  await page.goto("/");
  await choose(page, "Заметка");
  await page.locator("#noteTitle").fill(title);
  await expect(page.locator("#noteSaveStatus")).toContainText("Не удалось сохранить");
  await expect(page.locator("#noteSavedLocally")).toBeEmpty();
  await page.locator("#saveNoteTop").click();
  await expect(page.locator("#noteEditor")).toBeVisible();
  await expect(page.locator("#noteTitle")).toHaveValue(title);
  await expect(page.locator("#noteSavedLocally")).toBeEmpty();
});
