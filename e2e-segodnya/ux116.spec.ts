import { expect, test } from "@playwright/test";

test("a timed task is one calendar entry and opens the same task", async ({ page }) => {
  await page.goto("/");
  await page.locator("#todayQuick").fill("QA 116 календарный таймблок");
  await page.locator("#todayQuick").press("Enter");
  const row = page.locator("#todayView .task").filter({ hasText: "QA 116 календарный таймблок" }).first();
  await row.locator(".task-more summary").click();
  await row.locator("[data-action=edit]").click();
  await page.locator("[data-set-date=today]").click();
  await page.locator("#editTime").fill("14:35");
  await page.locator("#saveTaskTop").click();
  const saved = page.locator("#todayView .task").filter({ hasText: "QA 116 календарный таймблок" }).first();
  await saved.locator(".task-more summary").click();
  await saved.getByRole("button", { name: "Показать в календаре" }).click();
  const task = page.locator("#calendarAgenda .calendar-task");
  await expect(task).toHaveCount(1);
  await expect(task).toContainText("14:35");
  await task.click();
  await expect(page.locator("#editTitle")).toHaveValue("QA 116 календарный таймблок");
  await page.locator("#editTitle").fill("QA 116 название изменено");
  await page.locator("#saveTaskTop").click();
  await expect(task).toHaveCount(1);
  await expect(task).toContainText("QA 116 название изменено");
});

test.describe("mobile audit fixes", () => {
  test.use({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true });
  test("edit header remains actionable with a short viewport and protects drafts", async ({ page }) => {
    await page.goto("/");
    await page.locator(".mobile-nav [data-view=calendar]").click();
    const plus = page.locator("#calendarMobileNew");
    await plus.click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#calendarEventDialog")).toBeHidden();
    await plus.click();
    await page.locator("#eventTitle").fill("QA несохранённое");
    await page.setViewportSize({ width: 320, height: 435 });
    await page.evaluate(() => document.documentElement.classList.add("keyboard-open"));
    const save = page.locator("#calendarEventDialog .calendar-editor-save");
    await expect(save).toBeInViewport();
    await page.keyboard.press("Escape");
    const confirm = page.locator("#calendarDraftDialog");
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Продолжить редактирование" }).click();
    await expect(page.locator("#eventTitle")).toHaveValue("QA несохранённое");
    await page.keyboard.press("Escape");
    await confirm.getByRole("button", { name: "Выйти без сохранения" }).click();
    await expect(page.locator("#calendarEventDialog")).toBeHidden();
    await expect(page.locator("#calendarAgenda")).not.toContainText("QA несохранённое");
  });
  test("narrow quick entry keeps voice reachable in its menu", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#todayView [data-voice=today]")).toBeHidden();
    const quick = await page.locator("#todayQuick").boundingBox();
    expect(quick!.width).toBeGreaterThanOrEqual(200);
    await page.locator("#quickEntryTrigger").click();
    await expect(page.locator("#quickEntryDialog").getByRole("button", { name: "Голосовой ввод" })).toBeVisible();
  });
});

test("reminder shows there is another configured time and keeps it editable", async ({ page }) => {
  await page.goto("/");
  await page.locator(".rail [data-view=reminders]").click();
  await page.locator("#newReminder").click();
  await page.locator("#reminderTitle").fill("QA 116 повторное напоминание");
  await page.locator("#reminderDate").fill("2031-01-07");
  await page.getByLabel("Время 1", { exact: true }).fill("13:30");
  await page.locator("#addReminderTime").click();
  await page.getByLabel("Время 2", { exact: true }).fill("18:45");
  await page.locator("#reminderForm").getByRole("button", { name: "Сохранить", exact: true }).click();
  const reminder = page.getByRole("button", { name: "Изменить напоминание: QA 116 повторное напоминание" });
  await expect(reminder).toContainText("ещё 1");
  await reminder.click();
  await expect(page.getByLabel("Время 2", { exact: true })).toHaveValue("18:45");
});

test("copy preview states additions and existing tasks; declining does not import", async ({ page }) => {
  await page.goto("/");
  await page.locator("#todayQuick").fill("QA 116 исходное дело");
  await page.locator("#todayQuick").press("Enter");
  await page.locator("#settingsBtn").click();
  await page.locator("summary").filter({ hasText: /^Данные и копии/ }).click();
  const payload = { app: "Сегодня", formatVersion: 2, state: { tasks: [{ id: "qa-copy-116", title: "QA 116 дело из копии", today: true, createdAt: Date.now(), updatedAt: Date.now() }] } };
  const setFile = () => page.locator("#importDataFile").setInputFiles({ name: "qa-copy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(payload)) });
  let prompt = "";
  page.once("dialog", async d => { prompt = d.message(); await d.dismiss(); });
  await setFile();
  await expect.poll(() => prompt).toMatch(/добавится 1; останется из текущих 1/);
  const titles = () => page.evaluate(() => (window as unknown as { __segodnya:{getState():{tasks:{title:string}[]}} }).__segodnya.getState().tasks.map(t => t.title));
  expect(await titles()).not.toContain("QA 116 дело из копии");
  page.once("dialog", d => d.accept());
  await setFile();
  await expect.poll(titles).toEqual(expect.arrayContaining(["QA 116 исходное дело", "QA 116 дело из копии"]));
});
