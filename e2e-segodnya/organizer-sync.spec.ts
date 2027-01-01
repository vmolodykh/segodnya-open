import { test, expect, type Page } from "@playwright/test";
async function login(page: Page, email: string) {
  await page.waitForFunction(() => typeof (window as unknown as { __segodnyaAuthTestSignIn?: unknown }).__segodnyaAuthTestSignIn === "function");
  await page.evaluate(async (value) => { const target = window as unknown as { __segodnyaAuthTestSignIn(email: string): Promise<void> }; await target.__segodnyaAuthTestSignIn(value); }, email);
  await expect(page.locator("#cloudBtn")).toHaveAttribute("data-sync-kind", "online", { timeout: 20000 });
  await expect(page.locator("#cloudBtn")).toHaveAttribute("aria-label", /Синхронизировано/);
}
async function diagnostics(page: Page) {
  return page.evaluate(() => (window as unknown as { __segodnyaOrganizer: { diagnostics(): { counters: Record<string, number>; status: string; errorPresent: boolean } } }).__segodnyaOrganizer.diagnostics());
}
test("new sections exchange notes, categories, reminder schedules and offline mutations", async ({ browser }) => {
  test.setTimeout(90000);
  const contexts = await Promise.all([browser.newContext({ serviceWorkers: "block" }), browser.newContext({ serviceWorkers: "block" })]);
  try {
    const [a, b] = await Promise.all(contexts.map((context) => context.newPage())); await Promise.all([a.goto("/"), b.goto("/")]);
    const email = `organizer-e2e-${Date.now()}@example.test`; await login(a, email); await login(b, email);
    await a.locator('.rail [data-view="notes"]').click(); await a.locator("#newNote").click(); await a.locator("#noteBody").fill("Synthetic synced note");
    await b.locator('.rail [data-view="notes"]').click(); await expect(b.locator("#noteList")).toContainText("Synthetic synced note", { timeout: 20000 });
    await a.locator("#closeNote").click(); await a.locator("#newNote").click(); await a.locator("#noteTitle").fill("Synthetic ordered note"); await a.locator("#closeNote").click();
    await expect(b.locator("#noteList")).toContainText("Synthetic ordered note", { timeout: 20000 });
    const orderedBefore = await a.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId));
    await a.locator(`#noteList [data-entity-id="${orderedBefore[0]}"]`).focus(); await a.keyboard.press("Control+ArrowDown");
    await expect.poll(() => b.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId))).toEqual([orderedBefore[1], orderedBefore[0]]);
    await a.locator('.rail [data-view="all"]').click(); await a.locator("#filterMoreBtn").click(); await a.getByRole("button", { name: "Управление категориями" }).click(); await a.locator("#newManagedCategory").click(); await a.locator("#managedCategoryName").fill("Synthetic category"); await a.locator("#categoryManagementCreateForm").getByRole("button", { name: "Создать" }).click(); await a.locator("#closeCategoryManagement").click();
    await b.locator('.rail [data-view="all"]').click(); await b.locator("#filterMoreBtn").click(); await b.getByRole("button", { name: "Управление категориями" }).click(); await expect(b.locator('#categoryList .category-management-name')).toHaveText("Synthetic category", { timeout: 20000 }); await b.locator("#closeCategoryManagement").click();
    await a.locator('.rail [data-view="today"]').click(); await a.locator("#todayQuick").fill("Task survives category deletion"); await a.locator("#todayQuick").press("Enter");
    const categoryTask = a.locator("#todayList .task").filter({ hasText: "Task survives category deletion" }); await categoryTask.locator(".task-more summary").click(); await categoryTask.locator(".task-category").selectOption({ label: "Synthetic category" });
    await b.locator('.rail [data-view="today"]').click(); const remoteTask = b.locator("#todayList .task").filter({ hasText: "Task survives category deletion" }); await expect(remoteTask.locator(".task-category option:checked")).toHaveText("Synthetic category", { timeout: 20000 });
    await contexts[1].setOffline(true);
    await a.locator('.rail [data-view="all"]').click(); await a.locator("#filterMoreBtn").click(); await a.getByRole("button", { name: "Управление категориями" }).click(); await a.locator('#categoryList button[aria-label="Удалить категорию Synthetic category"]').click(); await a.locator("#confirmCategoryDelete").click(); await a.locator("#closeCategoryManagement").click();
    await expect(categoryTask.locator(".task-category")).toHaveValue("");
    await contexts[1].setOffline(false); await b.locator('.rail [data-view="all"]').click();
    await b.locator("#filterMoreBtn").click(); await b.getByRole("button", { name: "Управление категориями" }).click(); await expect(b.locator('#categoryList .category-management-row')).toHaveCount(0, { timeout: 20000 }); await b.locator("#closeCategoryManagement").click();
    await b.locator('.rail [data-view="today"]').click(); await expect(remoteTask.locator(".task-category")).toHaveValue("", { timeout: 20000 });
    await a.locator('.rail [data-view="reminders"]').click(); await a.locator("#newReminder").click(); await a.locator("#reminderTitle").fill("Synthetic daily reminder"); await a.locator("#reminderRepeat").selectOption("daily"); await a.locator("#reminderTimes input").first().fill("08:00"); await a.locator("#addReminderTime").click(); await a.locator("#reminderTimes input").nth(1).fill("18:00"); await a.locator("#reminderForm").getByRole("button", { name: "Сохранить", exact: true }).click();
    await b.locator('.rail [data-view="reminders"]').click(); await expect(b.locator("#reminderList")).toContainText("Synthetic daily reminder", { timeout: 20000 });
    const reminderButton = (page: Page) => page.getByRole("button", { name: "Изменить напоминание: Synthetic daily reminder" });
    await reminderButton(a).click();
    await a.locator("#reminderForm").getByLabel("Режим", { exact: true }).selectOption("persistent");
    await a.locator("#reminderForm").getByLabel("Повтор через, мин").fill("30");
    await a.locator("#reminderForm").getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect.poll(() => b.evaluate(() => {
      const app = (window as unknown as { __segodnyaOrganizer: { repository: { entities(): { title: string; schedule?: { alertPolicy?: { repeatMinutes?: number } } }[] } } }).__segodnyaOrganizer;
      return app.repository.entities().find(entity => entity.title === "Synthetic daily reminder")?.schedule?.alertPolicy?.repeatMinutes;
    })).toBe(30);
    await reminderButton(b).click();
    await expect(b.locator("#reminderForm").getByLabel("Режим", { exact: true })).toHaveValue("persistent");
    await expect(b.locator("#reminderForm").getByLabel("Повтор через, мин")).toHaveValue("30");
    await b.locator("#cancelReminderEdit").click();
    await b.locator('.rail [data-view="notes"]').click();
    b.once("dialog", async (dialog) => { console.log(`Unexpected note editor dialog: ${dialog.message()}`); await dialog.accept(); });
    await b.locator("#noteList .note-select").filter({ hasText: "Synthetic synced note" }).click(); await expect(b.locator("#noteEditor")).toBeVisible();
    await contexts[1].setOffline(true); await b.locator("#noteBody").fill("Synthetic offline change");
    await contexts[1].setOffline(false);
    await a.locator('.rail [data-view="notes"]').click(); await expect(a.locator("#noteList")).toContainText("Synthetic offline change", { timeout: 20000 });
    await b.reload(); await b.locator('.rail [data-view="notes"]').click(); await expect(b.locator("#noteList")).toContainText("Synthetic offline change");
    await expect.poll(async () => (await diagnostics(a)).status).toBe("Синхронизировано");
    await expect.poll(async () => (await diagnostics(b)).status).toBe("Синхронизировано");
  } finally { await Promise.all(contexts.map((context) => context.close())); }
});

test("organizer two-client post-mutation counters remain unchanged for ten minutes", async ({ browser }, testInfo) => {
  test.setTimeout(12 * 60000);
  const contexts = await Promise.all([browser.newContext({ serviceWorkers: "block" }), browser.newContext({ serviceWorkers: "block" })]);
  try {
    const [a, b] = await Promise.all(contexts.map((context) => context.newPage())); await Promise.all([a.goto("/"), b.goto("/")]);
    const email = `organizer-idle-${Date.now()}@example.test`; await login(a, email); await login(b, email);
    await a.locator('.rail [data-view="notes"]').click(); await a.locator("#newNote").click(); await a.locator("#noteBody").fill("Synthetic post-mutation note");
    await b.locator('.rail [data-view="notes"]').click(); await expect(b.locator("#noteList")).toContainText("Synthetic post-mutation note", { timeout: 20000 });
    await b.locator("#noteList .note-select").first().click(); await expect(b.locator("#noteEditor")).toBeVisible(); await b.locator("#noteBody").fill("Synthetic edited on B");
    await expect(a.locator("#noteList")).toContainText("Synthetic edited on B", { timeout: 20000 });
    await b.locator("#removeNoteTop").click();
    await b.locator("dialog[aria-labelledby=removal-heading]").getByRole("button", { name: "Удалить", exact: true }).click();
    await expect(a.locator("#noteList article")).toHaveCount(0, { timeout: 20000 });
    await expect(b.locator("#noteList article")).toHaveCount(0, { timeout: 20000 });
    await expect.poll(async () => (await diagnostics(a)).status).toBe("Синхронизировано"); await expect.poll(async () => (await diagnostics(b)).status).toBe("Синхронизировано");
    await a.waitForTimeout(3000); const before = await Promise.all([a, b].map(diagnostics));
    const samples = [];
    for (let minute = 1; minute <= 10; minute++) {
      await a.waitForTimeout(60000); const current = await Promise.all([a, b].map(diagnostics)); samples.push({ minute, current });
      console.log(JSON.stringify({ organizerIdleMinute: minute, counters: current.map((item) => item.counters) }));
      for (let client = 0; client < 2; client++) { expect(current[client].counters).toEqual(before[client].counters); expect(current[client].status).toBe("Синхронизировано"); expect(current[client].errorPresent).toBe(false); }
    }
    await testInfo.attach("organizer-ten-minute-diagnostics.json", { body: JSON.stringify({ before, samples }, null, 2), contentType: "application/json" });
  } finally { await Promise.all(contexts.map((context) => context.close())); }
});

test("independent habit dates survive concurrent offline changes and account switch", async ({ browser }) => {
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const pages = await Promise.all(contexts.map(context => context.newPage()));
    const [a, b] = pages;
    await Promise.all(pages.map(page => page.goto("/")));
    const email = `habit-e2e-${Date.now()}@example.test`;
    for (const page of pages) { await login(page, email); await page.locator('.rail [data-view="habits"]').click(); }
    await a.getByRole("button", { name: "Создать привычку" }).click();
    const editor = a.locator(".habit-dialog[open]");
    await editor.getByLabel("Название", { exact: true }).fill("Синхронизация привычек");
    const yesterday = await a.evaluate(() => {
      const date = new Date(); date.setDate(date.getDate() - 1);
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, index) => String(part).padStart(index ? 2 : 4, "0")).join("-");
    });
    await editor.getByLabel("Дата начала").fill(yesterday);
    await editor.getByRole("button", { name: "Сохранить привычку" }).click();
    const unchecked = "Нет отметки · Синхронизация привычек";
    await expect(b.getByRole("button", { name: unchecked, exact: true })).toBeVisible({ timeout: 20000 });
    await Promise.all(contexts.map(context => context.setOffline(true)));
    await b.getByRole("button", { name: "Предыдущий день" }).click();
    await Promise.all(pages.map(page => page.getByRole("button", { name: unchecked, exact: true }).click()));
    await Promise.all(contexts.map(context => context.setOffline(false)));
    for (const page of pages) {
      await page.getByRole("button", { name: "Статистика", exact: true }).click();
      await expect(page.locator(".habit-stat")).toContainText("Выполнено 2", { timeout: 20000 });
      await expect.poll(async () => (await diagnostics(page)).status).toBe("Синхронизировано");
    }
    const archive = await a.evaluate(() => (window as unknown as {
      __segodnyaOrganizer: { exportData(): { entities: { organizerFeature: string }[] } }
    }).__segodnyaOrganizer.exportData());
    expect(archive.entities.filter(item => item.organizerFeature === "habitMark")).toHaveLength(2);
    await login(b, `habit-other-${Date.now()}@example.test`);
    await expect(b.locator("#habitsView")).not.toContainText("Синхронизация привычек");
  } finally { await Promise.all(contexts.map(context => context.close())); }
});

test("completed offline Focus sessions synchronize without starting a second timer", async ({ browser }) => {
  const [offline, online] = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [a, b] = await Promise.all([offline.newPage(), online.newPage()]);
    await Promise.all([a.goto("/"), b.goto("/")]);
    const email = "focus-" + Date.now() + "@example.test";
    await Promise.all([login(a, email), login(b, email)]);
    await Promise.all([a, b].map(page => page.locator('.rail [data-view="focus"]').click()));
    await offline.setOffline(true);
    const focus = a.locator("#focusView");
    await focus.getByText("Настройки", { exact: true }).click();
    await focus.getByLabel("Минуты", { exact: true }).fill("0");
    await focus.getByLabel("Секунды", { exact: true }).fill("2");
    await focus.getByRole("button", { name: "Начать" }).click();
    await expect(focus.locator(".focus-phase")).toHaveText("Сеанс завершён");
    await offline.setOffline(false);
    const remote = b.locator("#focusView");
    await remote.getByText("История сеансов", { exact: true }).click();
    await expect(remote.locator("[data-focus-session]")).toHaveCount(1, { timeout: 20000 });
    await expect(remote.getByRole("button", { name: "Начать" })).toBeVisible();
    await remote.getByRole("button", { name: "Удалить сеанс" }).click();
    await b.locator("dialog[open]").getByRole("button", { name: "Удалить", exact: true }).click();
    await focus.getByText("История сеансов", { exact: true }).click();
    await expect(focus.locator("[data-focus-session]")).toHaveCount(0, { timeout: 20000 });
  } finally { await Promise.all([offline.close(), online.close()]); }
});
