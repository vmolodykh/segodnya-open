import { test, expect } from "@playwright/test";
import version from "../public/version.json" with { type: "json" };
test.beforeEach(async ({ page }) => {
  await page.route(/(?:firebaseio\.com|firebasedatabase\.app|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|segodnya-reminder-push\..*\.workers\.dev)/i, (route) => route.abort());
  await page.goto("/");
  await page.locator("#newNote").waitFor({ state: "attached" });
});
test("notes create, autosave, search, pin and confirmed deletion", async ({ page }) => {
  await page.locator('.rail [data-view="notes"]').click();
  await page.locator("#newNote").click();
  await expect(page.locator("#copyNote")).toBeHidden(); await expect(page.locator("#noteToTask")).toBeHidden();
  await page.locator("#noteBody").fill("Сохранённый текст\nВторая строка https://example.com");
  await page.locator("#noteActions summary").click(); await expect(page.locator("#copyNote")).toBeVisible();
  await page.locator("#noteBody").click(); await expect(page.locator("#copyNote")).toBeHidden();
  await page.locator("#saveNoteTop").click();
  await expect(page.locator("#noteEditor")).toBeHidden();
  await page.reload(); await page.locator('.rail [data-view="notes"]').click();
  await page.locator("#toggleNoteSearch").click(); await page.locator("#noteSearch").fill("ВТОРАЯ");
  await expect(page.locator("#noteList article")).toHaveCount(1);
  await page.locator("#noteList .note-select").click();
  await expect(page.locator("#noteList")).toBeHidden();
  await page.locator("#noteActions summary").click(); await page.locator("#pinNote").click();
  await page.locator("#closeNote").click(); await expect(page.locator("#noteList")).toContainText("★");
  await page.locator("#noteList .note-select").click();
  await page.locator("#removeNoteTop").click();
  await page.locator("dialog[aria-labelledby=removal-heading]").getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.locator("#noteList article")).toHaveCount(0);
});
test("notification actions persist a snoozed occurrence and complete the original occurrence", async ({ page }) => {
  const at = Date.now() - 60000;
  const id = "fixture-notification-action";
  await page.evaluate(({ id, at }) => {
    const organizer = (window as unknown as { __segodnyaOrganizer: { importData(value: unknown): void } }).__segodnyaOrganizer;
    organizer.importData({ schemaVersion: 1, entities: [{
      id, kind: "reminder", title: "Fixture reminder", enabled: true,
      schedule: { repeat: "once", startDate: "2026-11-19", times: ["12:00"], zone: "UTC", onceAt: at, days: [], monthDay: 1, intervalDays: 1 },
      createdAt: at, updatedAt: at,
    }] });
  }, { id, at });
  await page.evaluate(() => (window as any).__segodnyaOrganizer.repository.flushLocalStorage());
  const target = `/?reminder=${id}&scope=guest&at=${at}`;
  const read = async () => { await page.waitForFunction(() => "__segodnyaOrganizer" in window); return page.evaluate(() => {
    const organizer = (window as unknown as { __segodnyaOrganizer: { exportData(): { entities: Array<{ kind: string; state?: string; at?: number; snoozeUntil?: number }> } } }).__segodnyaOrganizer;
    return organizer.exportData().entities.filter(entity => entity.kind === "occurrence").map(({ state, at, snoozeUntil }) => ({ state, at, snoozeUntil }));
  }); };
  for (const [label, minutes] of [["5 минут", 5], ["10 минут", 10], ["15 минут", 15], ["30 минут", 30], ["1 час", 60], ["3 часа", 180], ["Завтра", 1440]] as const) {
    await page.goto(target + "&action=snooze");
    const before = Date.now();
    await page.locator("#notificationSnoozeDialog").getByRole("button", { name: label, exact: true }).click();
    await expect(page.locator("#notificationSnoozeDialog")).toBeHidden();
    await expect(page.locator("#reminderForm")).toBeHidden();
    const rows = await read();
    expect(rows).toEqual([{ state: "snoozed", at, snoozeUntil: expect.any(Number) }]);
    expect(Math.abs(rows[0]!.snoozeUntil! - before - minutes * 60000)).toBeLessThan(label === "Завтра" ? 61000 : 5000);
    await page.evaluate(() => (window as any).__segodnyaOrganizer.repository.flushLocalStorage());
  }
  page.once("dialog", dialog => void dialog.accept());
  await page.goto(target + "&action=done");
  await expect.poll(read).toEqual([{ state: "done", at, snoozeUntil: 0 }]);
});
test("mobile task checkbox has a 44px touch target and tapping its title does not complete it", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.locator("#todayQuick").fill("Проверить удобную область нажатия галочки");
  await page.locator("#todayQuick").press("Enter");
  const task = page.locator("#todayList .task").filter({ hasText: "Проверить удобную область нажатия галочки" });
  const box = await task.locator(".check").boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44); expect(box?.height).toBeGreaterThanOrEqual(44);
  await task.locator(".task-title").click();
  const rename = page.getByRole("textbox", { name: "Название дела" });
  await expect(rename).toBeFocused();
  await rename.press("Escape");
  await expect(task).not.toHaveClass(/done/);
  await task.locator(".task-title").click();
  await rename.fill("Название изменено в списке");
  await rename.press("Enter");
  await expect(page.locator("#todayList .task-title")).toContainText("Название изменено в списке");
});

test("mobile task menu moves the task to Today", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await page.locator('.mobile-nav [data-view="all"]').click();
  await page.locator("#allQuick").fill("Перенести заказ"); await page.locator("#allQuick").press("Enter");
  const row = page.locator("#allList .task").filter({ hasText: "Перенести заказ" });
  await row.locator(".task-more summary").click();
  await row.getByRole("button", { name: "В Сегодня", exact: true }).click();
  await expect(page.locator("#allList .task-title")).toHaveCount(0);
  await page.locator('.mobile-nav [data-view="today"]').click(); await expect(page.locator("#todayList .task-title")).toHaveText("Перенести заказ");
});
test("category chips scroll within the screen and reset appears only for active filters", async ({ page }) => {
  await page.locator('.rail [data-view="all"]').click();
  await page.setViewportSize({ width: 320, height: 800 });
  const reset = page.getByRole("button", { name: "Сбросить фильтры", exact: true });
  await expect(reset).toBeHidden();
  await page.evaluate(() => {
    const repository = (window as Window & { __segodnyaOrganizer: any }).__segodnyaOrganizer.repository;
    for (let index = 0; index < 20; index++) repository.patch(`ux-category-${index}`, "category", { title: `Категория ${index + 1}`, color: "#58735d", deletedAt: 0 });
  });
  await expect(page.locator("#categoryFilter button[data-category]")).toHaveCount(22);
  await page.locator("#filterMoreBtn").click();
  const metrics = await page.evaluate(() => {
    const filter = document.querySelector<HTMLElement>("#categoryFilter")!;
    return { client: filter.clientWidth, scroll: filter.scrollWidth, page: document.documentElement.scrollWidth };
  });
  expect(metrics.scroll).toBeGreaterThan(metrics.client); expect(metrics.page).toBeLessThanOrEqual(320);
  await page.locator('#categoryFilter button[data-category="ux-category-1"]').click();
  await expect(reset).toBeVisible();
  await reset.click();
  await expect(reset).toBeHidden();
  await expect(page.locator("#categoryFilter button[data-category='']")).toHaveClass(/active/);
});
test("category management close button stays square and at least 44px", async ({ page }) => {
  await page.locator('.rail [data-view="all"]').click();
  await page.locator("#filterMoreBtn").click(); await page.getByRole("button", { name: "Управление категориями" }).click();
  const box = await page.locator("#closeCategoryManagement").boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44); expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs((box?.width || 0) - (box?.height || 0))).toBeLessThanOrEqual(1);
});
test("mobile week view lists seven days and repeats a multiday event on each day", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.rail [data-view="calendar"]').click();
  await page.setViewportSize({ width: 390, height: 844 });
  const dates = await page.evaluate(() => {
    const start = new Date(); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const end = new Date(start); end.setDate(end.getDate() + 1);
    const key = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const repository = (window as Window & { __segodnyaOrganizer: any }).__segodnyaOrganizer.repository;
    repository.patch("calendar:ux-multiday", "assignment", { organizerFeature: "calendarEvent", calendarEventId: "ux-multiday", title: "Событие на два дня", startDate: key(start), endDate: key(end), allDay: true, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, reminderOffsetsMinutes: [], color: "#58735d", deletedAt: 0 });
    return { start: key(start), end: key(end) };
  });
  const week = page.locator("#calendarCanvas .calendar-week-grid");
  await expect(week.locator(".calendar-day-column")).toHaveCount(7);
  await expect(week.getByText("Событие на два дня")).toHaveCount(2);
  await expect(week).not.toContainText("Свободно");
  const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(pageWidth).toBeLessThanOrEqual(390);
  expect(dates.start).toMatch(/^\d{4}-\d\d-\d\d$/); expect(dates.end).toMatch(/^\d{4}-\d\d-\d\d$/);
});
test("category assignment survives rename and category removal preserves tasks", async ({ page }) => {
  await page.locator('.rail [data-view="all"]').click(); await page.locator("#filterMoreBtn").click(); await page.getByRole("button", { name: "Управление категориями" }).click();
  await page.locator("#newManagedCategory").click(); await page.locator("#managedCategoryName").fill("Автомобиль");
  await page.locator("#categoryManagementCreateForm").getByRole("button", { name: "Создать" }).click();
  await page.locator("#closeCategoryManagement").click();
  await page.locator('.rail [data-view="today"]').click();
  await page.locator("#todayQuick").fill("Заменить масло"); await page.locator("#todayQuick").press("Enter");
  const task = page.locator("#todayList .task").filter({ hasText: "Заменить масло" });
  await task.locator(".task-more summary").click(); await task.locator(".task-category").selectOption({ label: "Автомобиль" });
  await expect(task.locator(".task-category-label")).toHaveText("Автомобиль");
  await page.locator('.rail [data-view="all"]').click();
  await page.locator("#filterMoreBtn").click(); await page.getByRole("button", { name: "Управление категориями" }).click();
  await page.locator('#categoryList button[aria-label="Переименовать категорию Автомобиль"]').click();
  const name = page.locator('#categoryList input[aria-label="Новое название категории Автомобиль"]');
  await name.fill("Машина"); await page.locator('#categoryList').getByRole("button", { name: "Сохранить название категории" }).click();
  await page.locator("#closeCategoryManagement").click();
  await page.locator('.rail [data-view="today"]').click();
  await expect(task.locator(".task-category option:checked")).toHaveText("Машина");
  await page.locator('.rail [data-view="all"]').click(); await page.locator("#filterMoreBtn").click(); await page.getByRole("button", { name: "Управление категориями" }).click();
  await page.locator("#categoryList").getByRole("button", { name: "Удалить категорию Машина" }).click();
  await expect(page.locator("#deleteCategoryMessage")).toHaveText("Удалить категорию „Машина“? Задачи из этой категории сохранятся без категории.");
  await page.locator("#cancelCategoryDelete").click(); await expect(page.locator('#categoryList .category-management-name')).toHaveText("Машина");
  await page.locator("#categoryList").getByRole("button", { name: "Удалить категорию Машина" }).click();
  await page.locator("#confirmCategoryDelete").click();
  await page.locator("#closeCategoryManagement").click();
  await page.locator('.rail [data-view="today"]').click();
  await expect(task).toBeVisible(); await expect(task.locator(".task-category")).toHaveValue("");
});
test("category selector opens management without assigning a placeholder value", async ({ page }) => {
  await page.locator('.rail [data-view="all"]').click(); await page.locator("#filterMoreBtn").click(); await page.getByRole("button", { name: "Управление категориями" }).click();
  await page.locator("#newManagedCategory").click(); await page.locator("#managedCategoryName").fill("Work"); await page.locator("#categoryManagementCreateForm").getByRole("button", { name: "Создать" }).click(); await page.locator("#closeCategoryManagement").click();
  await page.locator('.rail [data-view="today"]').click(); await page.locator("#todayQuick").fill("Keep category selected"); await page.locator("#todayQuick").press("Enter");
  const task = page.locator("#todayList .task").filter({ hasText: "Keep category selected" }), select = task.locator(".task-category");
  await task.locator(".task-more summary").click(); await select.selectOption({ label: "Work" }); const selected = await select.inputValue();
  await select.selectOption({ label: "Управлять категориями" }); await expect(page.locator("#categoryManagementDialog")).toBeVisible();
  await expect(select).toHaveValue(selected); await expect(page.locator("#categoryList .category-management-name")).toHaveText("Work");
  await page.locator("#closeCategoryManagement").click(); await expect(select).toHaveValue(selected);
});
test("subtasks live in the compatible organizer assignments collection and survive task rerender", async ({ page }) => {
  const taskId = await page.evaluate(() => {
    const api = (window as Window & { __segodnya: any }).__segodnya;
    const task = api.createTask("Родительская задача", "inbox");
    const tasks = api.getState().tasks.map((item: any) => item.id === task.id ? { ...item, steps: [{ id: "step-stable", text: "Основной шаг", done: false, order: 0 }] } : item);
    api.replaceTasks(tasks); return String(task.id);
  });
  await page.locator('.rail [data-view="all"]').click();
  const task = page.locator(`.task[data-task="${taskId}"]`);
  await expect(task.locator(".task-subtasks summary")).toHaveAccessibleName("Подзадачи · 0/1");
  await expect(task.locator(".task-subtask-panel")).toBeHidden();
  await task.locator(".task-subtasks summary").click();
  await task.getByLabel("Действия подзадачи: Основной шаг", { exact: true }).click();
  await task.getByRole("button", { name: "Добавить вложенную к: Основной шаг" }).click();
  await task.locator(".task-subtask-add input").fill("Проверить совместимость");
  await task.locator(".task-subtask-add button[type=submit]").click();
  await expect(task).toContainText("Проверить совместимость");
  await task.locator(".task-subtask-child input").check();
  await expect(task.locator(".task-subtask-child input")).toBeChecked();
  const saved = await page.evaluate(() => (window as Window & { __segodnyaOrganizer: any }).__segodnyaOrganizer.repository.entities()
    .filter((item: any) => item.organizerFeature === "subtask").map((item: any) => ({ kind: item.kind, parent: item.subtaskTaskId, step: item.stepId })));
  expect(saved).toEqual([{ kind: "assignment", parent: taskId, step: "step-stable" }]);
});
test("one-time migration preserves locally stored 1.0.7 nested subtasks before stripping them from task state", async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("segodnya_app_v0_7")) return;
    localStorage.setItem("segodnya_app_v0_7", JSON.stringify({ tasks: [{ id: "legacy-subtask-task", title: "Старая задача", inbox: true, steps: [{ id: "legacy-step", text: "Старый шаг", children: [{ id: "legacy-child", text: "Сохранить подзадачу", done: true, order: 0 }] }] }], tombstones: {}, ui: { theme: "light" } }));
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as Window & { __segodnyaOrganizer: any }).__segodnyaOrganizer?.getSubtasks("legacy-subtask-task", "legacy-step"))).toEqual([{ id: "legacy-child", text: "Сохранить подзадачу", done: true, order: 0 }]);
  const tasks = await page.evaluate(() => (window as Window & { __segodnya: any }).__segodnya.getState().tasks);
  expect(tasks.find((task: any) => task.id === "legacy-subtask-task").steps[0]).not.toHaveProperty("children");
  const backups = await page.evaluate(() => JSON.parse(localStorage.getItem("segodnya_local_backups_v2") || "[]"));
  expect(backups.some((entry: any) => entry.reason.includes("подзадач"))).toBe(true);
});
test("daily reminder keeps its paused state, reactivates from editor, and deletes", async ({ page }) => {
  await page.locator('.rail [data-view="reminders"]').click(); await page.locator("#newReminder").click();
  await page.locator("#reminderTitle").fill("Проверка расписания"); await page.locator("#reminderRepeat").selectOption("daily");
  await page.locator("#reminderTimes input").first().fill("08:00"); await page.locator("#addReminderTime").click(); await page.locator("#reminderTimes input").nth(1).fill("18:00"); await page.locator("#reminderZone").fill("Asia/Novosibirsk");
  await page.locator("#reminderForm").getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator("#reminderList")).toContainText("Проверка расписания");
  await expect(page.locator("#reminderList .reminder-more")).toHaveCount(0);
  await expect(page.locator("#reminderList .list-menu summary")).toBeVisible();
  await expect(page.locator("#reminderList")).not.toContainText("Приостановить");
  await page.locator("#reminderList").getByRole("button", { name: /^Изменить напоминание:/ }).click();
  await expect(page.locator("#reminderTimes input")).toHaveCount(2); await expect(page.locator("#reminderTimes input").nth(1)).toHaveValue("18:00");
  await page.locator("#reminderEnabled").uncheck();
  await page.locator("#reminderForm").getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator("#reminderList")).toContainText("Приостановлено");
  await page.locator("#reminderList").getByRole("button", { name: /^Изменить напоминание:/ }).click();
  await page.locator("#reminderEnabled").check();
  await page.locator("#reminderForm").getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator("#reminderList")).not.toContainText("Приостановлено");
  await page.locator("#reminderList .list-menu summary").click();
  await page.locator("#reminderList").getByRole("button", { name: "Удалить напоминание", exact: true }).click();
  await page.locator("dialog[aria-labelledby=removal-heading]").getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.locator("#reminderList article")).toHaveCount(0);
});
test("new sections fit compact screens in both themes with large notes", async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 740 });
    await page.locator('.mobile-nav [data-view="notes"]').click();
    await page.locator("#newNote").click(); await page.locator("#noteBody").fill("ОченьДлиннаяСтрока".repeat(300));
    const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);
    await page.locator("#closeNote").click(); await page.locator("#themeBtn").click();
  }
});
test("four quick mobile sections and fixed Sections menu fit compact widths", async ({ page }) => {
  await page.locator('.rail [data-view="all"]').click();
  const nav = page.locator(".mobile-nav");
  await expect(nav.locator(".nav-btn")).toHaveCount(5);
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 740 });
    const layout = await page.evaluate(() => {
      const nav = document.querySelector(".mobile-nav")!, buttons = [...nav.querySelectorAll<HTMLButtonElement>(".nav-btn")];
      return { viewport: document.documentElement.clientWidth, pageWidth: document.documentElement.scrollWidth, navWidth: nav.getBoundingClientRect().width, buttons: buttons.map((button) => { const rect = button.getBoundingClientRect(); return { top: rect.top, left: rect.left, right: rect.right, width: rect.width, height: rect.height, label: button.querySelector(".nav-label-compact")?.textContent }; }) };
    });
    expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewport);
    expect(layout.navWidth).toBeLessThanOrEqual(layout.viewport);
    expect(layout.buttons).toHaveLength(5);
    expect(new Set(layout.buttons.map(button => button.top)).size).toBe(1);
    expect(layout.buttons.every((button) => button.width >= 44 && button.height >= 44 && button.left >= 0 && button.right <= layout.viewport)).toBe(true);
    expect(layout.buttons.slice(0, 4).map((button) => button.label)).toEqual(["Сегодня", "Дела", "Календарь", "Заметки"]);
    await expect(nav.getByRole("button", { name: "Разделы" })).toBeVisible();
  }
  await page.setViewportSize({ width: 360, height: 740 });
  const sections = [["today", "Сегодня"], ["all", "Все дела"], ["calendar", "Календарь"], ["notes", "Заметки"]] as const;
  for (const [view, title] of sections) {
    const button = page.locator(`.mobile-nav [data-view="${view}"]`);
    await button.click(); await expect(button).toHaveClass(/active/);
    await expect(page.locator(`#${view}View h1`)).toHaveText(title);
  }
  await page.locator(".sections-button").click();
  await page.getByRole("button", { name: "Напоминания", exact: true }).click();
  await expect(page.locator("#remindersView h1")).toHaveText("Напоминания");
  await page.locator(".sections-button").click(); await page.locator("#configureQuickSections").click();
  await page.locator('#quickSectionSlots select[data-quick-slot="0"]').selectOption("habits");
  await page.locator("#saveQuickSections").click();
  await expect(page.locator('.mobile-nav [data-view="habits"]')).toBeVisible();
  await page.reload(); await page.locator("#newNote").waitFor({ state: "attached" });
  await expect(page.locator('.mobile-nav [data-view="habits"]')).toBeVisible();
});
test("settings keep maintenance controls collapsed and categories live in All tasks", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator("#settingsBtn").click();
  await expect(page.locator("#headerVersion")).toHaveText(version.versionName);
  await expect(page.locator("#updateBtn")).toHaveCount(0);
  await expect(page.locator("#serviceTools")).toBeHidden();
  await expect(page.getByText("Экспортировать диагностику", { exact: true })).toBeHidden();
  await expect(page.locator(".settings-nav")).toHaveCount(0);
  await expect(page.locator('.mobile-nav [data-view="settings"]')).toHaveCount(0);
  await page.locator("#settingsBtn").click({ delay: 1400 });
  await expect(page.locator("#serviceTools")).toBeVisible();
  await page.getByText("Диагностика синхронизации", { exact: true }).click();
  await expect(page.getByText("Экспортировать диагностику", { exact: true })).toBeVisible();
  await page.locator("#closeServiceTools").click(); await expect(page.locator("#serviceTools")).toBeHidden();
  await expect(page.locator("#themeLight")).toHaveCount(0); await expect(page.locator("#themeDark")).toHaveCount(0);
  await expect(page.locator("#categoriesView")).toHaveCount(0);
  await expect(page.locator('.rail [data-view="categories"]')).toHaveCount(0);
  await page.locator('.mobile-nav [data-view="all"]').click();
  await expect(page.locator("#categoryFilter")).toContainText("Все категории");
  await expect(page.locator("#categoryFilter")).toContainText("Без категории");
});

test("task category menu creates a unique category and assigns it on a compact mobile row", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.locator("#todayQuick").fill("Компактная задача"); await page.locator("#todayQuick").press("Enter");
  const task = page.locator("#todayList .task").filter({ hasText: "Компактная задача" });
  await expect(task.locator(".task-inline-actions > .task-more")).toHaveCount(1);
  await task.locator(".task-more summary").click();
  await task.locator(".task-category").selectOption("__create_category__");
  await page.locator("#taskCategoryCreateForm").getByRole("button", { name: "Создать" }).click();
  await expect(page.locator(".category-create-dialog")).toBeVisible();
  await page.locator("#taskCategoryCreateName").fill("Срочные дела");
  await page.locator("#taskCategoryCreateForm").getByRole("button", { name: "Создать" }).click();
  await expect(task.locator(".task-category")).toHaveValue(/.+/);
  await expect(task.locator(".task-category option:checked")).toHaveText("Срочные дела");
  await expect(task.locator(".task-inline-actions > .status")).toHaveCount(0);
  await page.locator("#todayQuick").fill("Вторая задача категории"); await page.locator("#todayQuick").press("Enter");
  const second = page.locator("#todayList .task").filter({ hasText: "Вторая задача категории" });
  await second.locator(".task-more summary").click(); await second.locator(".task-category").selectOption("__create_category__");
  await page.locator("#taskCategoryCreateName").fill("Срочные дела");
  await page.locator("#taskCategoryCreateForm").getByRole("button", { name: "Создать" }).click();
  await expect(second.locator(".task-category option:checked")).toHaveText("Срочные дела");
  await expect(page.locator("#categoryList .category-management-row")).toHaveCount(1);
});

test("notes and reminders reorder by dragging rows and keep reminder schedules unchanged", async ({ page }) => {
  const drag = async (list: string, fromId: string, toId: string, before: boolean) => {
    const source = page.locator(`${list} [data-entity-id="${fromId}"] .note-select, ${list} [data-entity-id="${fromId}"] .reminder-heading`);
    const target = page.locator(`${list} [data-entity-id="${toId}"]`);
    const a = await source.boundingBox(), b = await target.boundingBox(); expect(a).not.toBeNull(); expect(b).not.toBeNull();
    const x = a!.x + Math.min(30, a!.width / 2), y = a!.y + a!.height / 2, endY = before ? b!.y + 2 : b!.y + b!.height - 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, endY, { steps: 8 }); await page.mouse.up();
  };
  await page.locator('.rail [data-view="notes"]').click();
  for (const title of ["Заметка порядок A", "Заметка порядок B", "Заметка порядок C", "Заметка порядок D", "Заметка порядок E"]) { await page.locator("#newNote").click(); await page.locator("#noteTitle").fill(title); await page.locator("#closeNote").click(); }
  const noteIds = await page.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId!));
  const noteTitles = new Map(await page.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => [(row as HTMLElement).dataset.entityId!, row.querySelector(".note-select")?.getAttribute("aria-label") || ""] as const)));
  expect(noteIds).toHaveLength(5); await expect(page.locator("#noteList [data-order-handle]")).toHaveCount(0);
  await drag("#noteList", noteIds[0], noteIds[4], false);
  await expect.poll(() => page.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId))).toEqual([noteIds[1], noteIds[2], noteIds[3], noteIds[4], noteIds[0]]);
  await drag("#noteList", noteIds[0], noteIds[1], true);
  await expect.poll(() => page.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId))).toEqual(noteIds);
  await drag("#noteList", noteIds[0], noteIds[1], false);
  await expect.poll(() => page.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId))).toEqual([noteIds[1], noteIds[0], noteIds[2], noteIds[3], noteIds[4]]);
  await page.locator(`#noteList [data-entity-id="${noteIds[0]}"] .note-select`).click(); await expect(page.locator("#noteEditor")).toBeVisible();
  await page.locator("#noteBody").fill("Изменение без перемещения"); await page.locator("#closeNote").click();
  await expect(page.locator(`#noteList [data-entity-id="${noteIds[0]}"] .note-select`)).toHaveAccessibleName(noteTitles.get(noteIds[0])!);
  await expect(page.locator(`#noteList [data-entity-id="${noteIds[0]}"] .note-preview`)).toHaveText("Изменение без перемещения");
  await page.locator(`#noteList [data-entity-id="${noteIds[0]}"] .note-select`).click(); await page.locator("#closeNote").click();
  await page.reload(); await page.locator('.rail [data-view="notes"]').click();
  await expect.poll(() => page.locator("#noteList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId))).toEqual([noteIds[1], noteIds[0], noteIds[2], noteIds[3], noteIds[4]]);
  await page.locator('.rail [data-view="reminders"]').click();
  for (const title of ["Напоминание порядок A", "Напоминание порядок B", "Напоминание порядок C"]) { await page.locator("#newReminder").click(); await page.locator("#reminderTitle").fill(title); await page.locator("#reminderRepeat").selectOption("daily"); await page.locator("#reminderTimes input").first().fill("23:59"); await page.locator("#reminderForm").getByRole("button", { name: "Сохранить", exact: true }).click(); }
  const reminderIds = await page.locator("#reminderList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId!));
  expect(reminderIds).toHaveLength(3); await expect(page.locator("#reminderList [data-order-handle]")).toHaveCount(0);
  const snapshot = async () => page.evaluate(() => (window as any).__segodnyaOrganizer.repository.snapshot().entities.filter((entry: any) => entry.kind === "reminder").map((entry: any) => ({ id: entry.id, schedule: entry.schedule, enabled: entry.enabled })));
  const before = await snapshot(); await drag("#reminderList", reminderIds[0], reminderIds[2], false);
  await expect.poll(() => page.locator("#reminderList [data-order-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entityId))).toEqual([reminderIds[1], reminderIds[2], reminderIds[0]]);
  expect(await snapshot()).toEqual(before);
  await page.locator(`#reminderList [data-entity-id="${reminderIds[0]}"] button[aria-label^="Изменить напоминание:"]`).click(); await expect(page.locator("#reminderForm")).toBeVisible();
  await page.locator("#cancelReminderEdit").click();
});
test("mobile touch long press reorders directly from a note row", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 }); await page.locator('.mobile-nav [data-view="notes"]').click();
  for (const title of ["Touch order A", "Touch order B", "Touch order C"]) { await page.locator("#newNote").click(); await page.locator("#noteTitle").fill(title); await page.locator("#closeNote").click(); }
  const rows = page.locator("#noteList [data-order-row]"), ids = await rows.evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.entityId!));
  const fromBox = await page.locator(`#noteList [data-entity-id="${ids[0]}"] .note-select`).boundingBox();
  const toBox = await page.locator(`#noteList [data-entity-id="${ids[2]}"]`).boundingBox(); expect(fromBox).not.toBeNull(); expect(toBox).not.toBeNull();
  const cdp = await page.context().newCDPSession(page); await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  const x = fromBox!.x + 24, y = fromBox!.y + fromBox!.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] }); await page.waitForTimeout(500);
  await expect(page.locator(`#noteList [data-entity-id="${ids[0]}"]`)).toHaveClass(/is-dragging/);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: toBox!.y + toBox!.height - 2, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(() => rows.evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.entityId))).toEqual([ids[1], ids[2], ids[0]]);
  await cdp.detach();
});

test.describe("reminder time-zone default", () => {
  test.use({ timezoneId: "Asia/Novosibirsk" });
  test("uses the device IANA time zone instead of UTC", async ({ page }) => {
    const deviceZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    await page.locator('.rail [data-view="reminders"]').click(); await page.locator("#newReminder").click();
    await expect(page.locator("#reminderZone")).toHaveValue(deviceZone); await expect(page.locator("#reminderZone")).toHaveValue("Asia/Novosibirsk");
  });
});

test("calendar creates and edits a multiday event with multiple reminders", async ({ page }) => {
  await page.locator('.rail [data-view="calendar"]').click();
  await page.locator("#calendarDatePicker").fill("2026-11-16");
  await page.locator("#calendarDatePicker").dispatchEvent("change");
  await page.locator("#newCalendarEvent").click();
  await page.locator("#eventTitle").fill("Выездной заказ");
  await page.locator("#eventStartDate").fill("2026-11-16");
  await page.locator("#eventAllDay").uncheck();
  await page.locator("#calendarAdvanced summary").click();
  await page.locator("#eventEndDate").fill("2026-11-17");
  await page.locator("#eventStartTime").fill("10:00");
  await page.locator("#eventEndTime").fill("12:00");
  await page.locator("#eventZone").fill("Asia/Novosibirsk");
  await page.locator('#eventReminderChoices input[value="1440"]').check();
  await page.locator('#eventReminderChoices input[value="0"]').check();
  await page.locator("#calendarEventForm").getByRole("button", { name: "Сохранить", exact: true }).click();
  const event = page.locator("#calendarCanvas .calendar-event").filter({ hasText: "Выездной заказ" });
  await expect(event).toHaveCount(2);
  await event.first().click();
  await expect(page.locator("#eventReminderChoices input:checked")).toHaveCount(2);
  await page.locator("#eventLocation").fill("Новосибирск");
  await page.locator("#calendarEventForm").getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator("#calendarAgenda")).toContainText("Новосибирск");
  await page.locator('[data-mode="month"]').click();
  for (const [date, count] of [["2026-12-02", 35], ["2027-02-01", 28], ["2028-02-29", 35], ["2026-08-01", 42]] as const) {
    await page.locator("#calendarDatePicker").fill(date);
    await expect(page.locator(".calendar-month-grid .calendar-month-day")).toHaveCount(count);
  }
  await page.locator("#calendarDatePicker").fill("2026-11-16");
  await page.locator('[data-mode="day"]').click();
  await expect(page.locator("#calendarAgenda")).toContainText("Выездной заказ");
  await page.locator("#calendarAgenda .calendar-event").first().click();
  await page.locator("#deleteCalendarEvent").click();
  await page.locator("dialog[aria-labelledby=removal-heading]").getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.locator("#calendarAgenda")).toContainText("На этот день ничего не запланировано");
});

test("compact task checklist supports editing, completion, collapse and reload", async ({ page }) => {
  await page.locator("#todayQuick").fill("Подготовить заказ"); await page.locator("#todayQuick").press("Enter");
  const task = page.locator("#todayList .task").filter({ hasText: "Подготовить заказ" });
  await task.locator(".task-more summary").click();
  await task.locator('[data-action="edit"].task-action').click();
  await page.locator("#newStep").fill("Подготовить материалы"); await page.locator("#addStep").click();
  await page.locator("#saveTaskTop").click();
  const subtasks = task.locator(".task-subtasks");
  const subtaskSummary = subtasks.locator("summary");
  await expect(subtaskSummary).toHaveAccessibleName("Подзадачи · 0/1");
  await subtaskSummary.click();
  await task.getByLabel("Действия подзадачи: Подготовить материалы", { exact: true }).click();
  await task.getByRole("button", { name: "Добавить вложенную к: Подготовить материалы" }).click();
  await task.getByLabel("Текст подзадачи").fill("Проверить крепёж");
  await task.locator(".task-subtask-add button[type=submit]").click();
  await expect(task.locator(".task-subtask-child")).toContainText("Проверить крепёж");
  const childMenu = task.locator(".task-subtask-child .task-subtask-more");
  await childMenu.locator("summary").click();
  await expect(childMenu.getByRole("button", { name: "Изменить", exact: true })).toHaveCount(0);
  await task.getByRole("button", { name: "Редактировать: Проверить крепёж" }).click();
  await task.locator(".task-subtask-inline-editor").getByLabel("Текст подзадачи").fill("Проверить инструмент");
  await task.getByRole("button", { name: "Сохранить подзадачу" }).click();
  await task.getByRole("checkbox", { name: "Выполнено: Подготовить материалы" }).check();
  await expect(subtasks.locator("summary")).toHaveAccessibleName("Подзадачи · 1/2");
  await expect(task.locator(".task-subtask.done span").first()).toHaveCSS("text-decoration-line", "line-through");
  await subtasks.locator("summary").click();
  await expect(task.locator(".task-subtask-panel")).toBeHidden();
  await expect(task.locator(".check")).not.toHaveText("✓");
  await page.reload(); await page.locator("#newNote").waitFor({ state: "attached" });
  const restored = page.locator("#todayList .task").filter({ hasText: "Подготовить заказ" });
  await expect(restored.locator(".task-subtask-panel")).toBeHidden();
  await restored.locator(".task-subtasks summary").click();
  await expect(restored.locator(".task-subtask-child")).toContainText("Проверить инструмент");
  await restored.getByRole("checkbox", { name: "Выполнено: Подготовить материалы" }).uncheck();
  await restored.getByLabel("Действия подзадачи: Проверить инструмент", { exact: true }).click();
  await restored.getByRole("button", { name: "Удалить: Проверить инструмент" }).click();
  await page.locator("dialog[aria-labelledby=removal-heading]").getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(restored.locator(".task-subtasks summary")).toHaveAccessibleName("Подзадачи · 0/1");
});

test("mobile sections reorder from the handle and retain the desktop order", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator(".sections-button").click();
  const choices = page.locator("#sectionChoices .section-choice");
  const initial = await choices.evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.section));
  await choices.nth(1).locator(".section-grip").press("ArrowUp");
  const expected = [initial[1], initial[0], ...initial.slice(2)];
  expect(await choices.evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.section))).toEqual(expected);
  await expect(page.locator(".navigation-dialog")).toBeVisible();
  await page.reload();
  await page.locator(".sections-button").click();
  expect(await choices.evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.section))).toEqual(expected);
});

test("formatted checklist round-trips while keeping plain text for older clients", async ({ page }) => {
  await page.locator('.rail [data-view="notes"]').click();
  await page.locator("#newNote").click();
  await page.locator("#noteTitle").fill("Тестовый список");
  await page.getByRole("button", { name: "Чек-лист", exact: true }).click();
  await page.keyboard.type("First");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second");
  const items = page.locator("#noteBody li[data-checked]");
  await expect(items).toHaveCount(2);
  await items.first().locator("input").check();
  await page.locator("#closeNote").click();
  await page.locator("#noteList .note-select").click();
  await expect(items.first().locator("input")).toBeChecked();
  const stored = await page.evaluate(() => (window as Window & { __segodnyaOrganizer: any }).__segodnyaOrganizer.repository.entities()
    .find((item: any) => item.title === "Тестовый список"));
  expect(stored.body).toBe("First\nSecond");
  expect(JSON.parse(stored.richBody).version).toBe(1);
});

test("today task drag changes priority in both directions", async ({ page }) => {
  await page.evaluate(() => {
    const app = (window as Window & { __segodnya: any }).__segodnya;
    app.createTask("QA перемещение приоритета", "today");
    app.switchView("today");
  });
  const item = page.locator(".task").filter({ hasText: "QA перемещение приоритета" }).locator(".task-title");
  for (const [target, expected] of [["#mainList", "#mainList"], ["#todayList", "#todayList"]]) {
    const start = (await item.boundingBox())!;
    await page.mouse.move(start.x + 5, start.y + 6);
    await page.mouse.down();
    await expect(page.locator(".task.sort-lifted")).toHaveCount(1);
    const end = (await page.locator(target).boundingBox())!;
    await page.mouse.move(end.x + 15, end.y + end.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator(expected).getByText("QA перемещение приоритета")).toBeVisible();
  }
});

test("plain edit from older client preserves the formatted revision before replacing it", async ({ page }) => {
  await page.locator('.rail [data-view="notes"]').click();
  await page.locator("#newNote").click();
  await page.locator("#noteTitle").fill("Совместимая заметка");
  await page.getByRole("button", { name: "Жирный", exact: true }).click();
  await expect(page.locator("#noteBody")).toBeFocused();
  await page.keyboard.type("Original");
  await page.locator("#closeNote").click();
  await page.evaluate(() => {
    const repo = (window as Window & { __segodnyaOrganizer: any }).__segodnyaOrganizer.repository;
    const note = repo.entities().find((item: any) => item.title === "Совместимая заметка");
    repo.patch(note.id, "note", { body: "Edit from 1.0.21" });
  });
  await page.locator("#noteList .note-select").click();
  await expect(page.locator("#noteBody")).toHaveText("Edit from 1.0.21");
  await expect(page.locator("#noteSaveStatus")).toContainText("Предыдущее форматирование");
  await page.locator("#noteBody").fill("Updated");
  await page.locator("#closeNote").click();
  const preserved = await page.evaluate(() => (window as Window & { __segodnyaOrganizer: any }).__segodnyaOrganizer.repository.entities()
    .find((item: any) => item.conflictOf && item.body === "Original"));
  expect(preserved.richBody).toContain('"type":"bold"');
});

test("quick add, placement, save and dirty close work with the compact task form", async ({ page }) => {
  await page.locator('.rail [data-view="all"]').click();
  await expect(page.locator("#allQuick")).toHaveValue("");
  await page.locator("#allQuick").fill("   "); await page.locator('[data-new="all"]').click();
  await expect(page.locator("#allList .task")).toHaveCount(0);
  await page.locator("#allQuick").fill("Новое дело"); await page.locator("#allQuick").press("Enter");
  const task = page.locator("#allList .task"); await expect(task).toHaveCount(1);
  await task.locator(".task-more summary").click(); await task.locator('[data-action="edit"]').click();
  await expect(page.locator("#editDue")).toHaveValue("");
  await page.locator("#editTitle").fill("Вариант без сохранения"); await page.locator("#cancelEdit").click();
  await expect(page.locator("#closeTaskDraft")).toBeVisible(); await page.locator("#discardTaskDraft").click();
  await expect(task).toContainText("Новое дело");
  await task.locator(".task-more summary").click(); await task.locator('[data-action="edit"]').click();
  await page.locator("#editTitle").fill("Изменённое дело"); await page.locator("#taskFormScroll").evaluate(el => el.scrollTop = el.scrollHeight);
  await expect(page.locator("#saveTaskTop")).toBeInViewport(); await page.locator("#saveTaskTop").click();
  await expect(task).toHaveCount(1); await expect(task).toContainText("Изменённое дело");
});

test("speech results enter the task title without a default name", async ({ page }) => {
  await page.evaluate(() => {
    class SpeechFixture {
      onresult!: (value: { results: Array<Array<{ transcript: string }> & { isFinal: boolean }> }) => void;
      onend!: () => void;
      start() {
        queueMicrotask(() => {
          this.onresult({ results: [Object.assign([{ transcript: "Подготовить справку" }], { isFinal: true })] });
          this.onend();
        });
      }
    }
    Object.defineProperty(window, "SpeechRecognition", { value: SpeechFixture, configurable: true });
  });
  await page.locator('.rail [data-view="today"]').click();
  await page.locator('[data-voice="today"]').click();
  await page.locator('[data-new="today"]').click();
  await expect(page.locator("#editTitle")).toHaveValue("Подготовить справку");
  await page.locator("#saveTaskTop").click();
  await expect(page.locator("#todayList .task-title")).toHaveText("Подготовить справку");
  await page.locator('.rail [data-view="all"]').click();
  await page.locator('[data-voice="all"]').click();
  await page.locator('[data-new="all"]').click();
  await expect(page.locator("#allView .task-title")).toHaveText("Подготовить справку");
});

test("the former inbox route projects a dated legacy item and its steps without rewriting storage", async ({ page }) => {
  await page.evaluate(() => {
    const store = JSON.parse(localStorage.getItem("segodnya_app_v0_7") || "{}");
    store.tasks = [{ id: "legacy-inbox-124", title: "Старое входящее дело", inbox: true, due: "2035-04-15",
      steps: [{ id: "old-step", text: "Сохранённый шаг", done: true, order: 0 }], note: "Прежний текст" }];
    localStorage.setItem("segodnya_app_v0_7", JSON.stringify(store));
  });
  await page.goto("/?view=inbox");
  await expect(page.locator('[data-view="inbox"]')).toHaveCount(0);
  const row = page.locator('#allList [data-task="legacy-inbox-124"]');
  await expect(row).toHaveCount(1);
  await row.locator(".task-subtasks summary").click();
  await expect(row.getByRole("checkbox", { name: "Выполнено: Сохранённый шаг" })).toBeChecked();
  await page.reload();
  await expect(row).toHaveCount(1);
  const legacy = await page.evaluate(() => (window as any).__segodnya.getState().tasks.find((task: any) => task.id === "legacy-inbox-124"));
  expect(legacy).toMatchObject({ inbox: true, today: false, due: "2035-04-15", note: "Прежний текст" });
});

test("calendar selection stays in the current mode across year and leap-month boundaries", async ({ page }) => {
  await page.locator('.rail [data-view="calendar"]').click();
  const picker = page.locator("#calendarDatePicker");
  await picker.fill("2026-12-31");
  await expect(page.locator(".calendar-day-heading").first()).toHaveAttribute("data-date", "2026-12-28");
  await expect(page.locator("#calendarPeriodTitle")).toContainText("2027");
  await page.locator('.calendar-day-heading[data-date="2027-01-02"]').click();
  await expect(page.locator('[data-mode="week"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#calendarAgendaTitle")).toContainText("2 января");
  await page.locator("#calendarNext").click();
  await expect(picker).toHaveValue("2027-01-09");
  await page.locator('[data-mode="month"]').click();
  await picker.fill("2028-01-31");
  await page.locator("#calendarNext").click();
  await expect(picker).toHaveValue("2028-02-29");
  await page.locator('.calendar-month-day[data-date="2028-02-28"]').click();
  await expect(page.locator('[data-mode="month"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-mode="day"]').click();
  await expect(picker).toHaveValue("2028-02-28");
  await page.locator("#newCalendarEvent").click();
  await expect(page.locator("#eventStartDate")).toHaveValue("2028-02-28");
  await expect(page.locator("#eventEndTime")).toHaveValue("");
});

test("global task search includes completed tasks from both sections", async ({ page }) => {
  await page.locator("#todayQuick").fill("Общий поиск · сегодня");
  await page.locator("#todayQuick").press("Enter");
  await page.locator('.rail [data-view="all"]').click();
  await page.locator("#allQuick").fill("Общий поиск · список");
  await page.locator("#allQuick").press("Enter");
  await page.locator("#allList .task").filter({ hasText: "Общий поиск · список" }).locator(".check").click();
  await page.locator("#toggleTaskSearch").click();
  await page.locator("#search").fill("  ОБЩИЙ   поиск ");
  await expect(page.locator("#allSearchResults .task")).toHaveCount(2);
  await expect(page.locator("#allSearchResults .task.done")).toContainText("Все дела");
  await expect(page.locator("#allList")).toBeHidden();
  await page.locator("#search").fill("Несуществующий запрос");
  await expect(page.locator("#allSearchResults")).toContainText("Ничего не найдено");
  await page.getByRole("button", { name: "Сбросить поиск" }).click();
  await expect(page.locator("#allSearchResults")).toBeHidden();
  await page.locator('.rail [data-view="today"]').click();
  await page.locator("#toggleTodaySearch").click();
  await page.locator("#todaySearch").fill("Общий поиск");
  await expect(page.locator("#todaySearchResults .task")).toHaveCount(2);
  await expect(page.locator("#todaySections")).toBeHidden();
});

test("calendar saves a title-only event and a timed event without an end", async ({ page }) => {
  await page.locator('.rail [data-view="calendar"]').click();
  await page.locator("#newCalendarEvent").click();
  await expect(page.locator("#eventAllDay")).toBeChecked();
  await expect(page.locator("#eventStartTime")).toBeHidden();
  await expect(page.locator("#eventLocation")).toBeHidden();
  await page.locator("#eventTitle").fill("Событие без времени");
  await page.locator("#calendarEventForm").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.locator("#calendarAgenda")).toContainText("Событие без времени");
  await page.locator("#newCalendarEvent").click();
  await page.locator("#eventTitle").fill("Событие без конца");
  await page.locator("#eventAllDay").uncheck();
  await page.locator("#eventStartTime").fill("16:30");
  await expect(page.locator("#eventEndTime")).toHaveValue("");
  await page.locator("#calendarEventForm").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.locator("#calendarAgenda")).toContainText("Событие без конца");
  await page.reload();
  await page.locator('.rail [data-view="calendar"]').click();
  await expect(page.locator("#calendarAgenda")).toContainText("Событие без конца");
});

test("Focus restores a paused stopwatch and records one session", async ({ page }) => {
  await page.locator('.rail [data-view="focus"]').click();
  const focus = page.locator("#focusView");
  await focus.getByRole("button", { name: "Секундомер" }).click();
  await focus.getByRole("button", { name: "Начать" }).click();
  await expect(focus.locator("output")).not.toHaveText("00:00");
  await focus.getByRole("button", { name: "Пауза" }).click();
  const paused = await focus.locator("output").textContent();
  await page.reload();
  await page.locator('.rail [data-view="focus"]').click();
  await expect(focus.locator("output")).toHaveText(paused!);
  page.once("dialog", dialog => void dialog.accept());
  await focus.getByRole("button", { name: "Остановить" }).click();
  await focus.getByText("История сеансов", { exact: true }).click();
  await expect(focus.locator("[data-focus-session]")).toHaveCount(1);
});

test("a short countdown linked to a task preserves its completion status", async ({ page }) => {
  await page.locator("#todayQuick").fill("Тест таймера");
  await page.locator("#todayQuick").press("Enter");
  const task = page.locator("#todayList .task").filter({ hasText: "Тест таймера" });
  await task.locator(".task-more summary").click();
  await task.getByRole("button", { name: "Запустить таймер" }).click();
  const focus = page.locator("#focusView");
  await expect(focus.locator(".focus-target")).toHaveText("Тест таймера");
  await focus.getByText("Настройки", { exact: true }).click();
  await focus.getByLabel("Минуты", { exact: true }).fill("0");
  await focus.getByLabel("Секунды", { exact: true }).fill("2");
  await focus.getByRole("button", { name: "Начать" }).click();
  await expect(focus.locator(".focus-phase")).toHaveText("Сеанс завершён");
  await page.locator('.rail [data-view="today"]').click();
  await expect(task).not.toHaveClass(/\bdone\b/);
});

test("Focus credits one duration entry and deleting the session removes its contribution", async ({ page }) => {
  await page.clock.install();
  await page.locator('.rail [data-view="habits"]').click();
  await page.getByRole("button", { name: "Создать привычку" }).click();
  const editor = page.locator(".habit-dialog[open]");
  await editor.getByLabel("Название", { exact: true }).fill("Учебный таймер");
  await editor.getByLabel("Тип отслеживания").selectOption("duration");
  await editor.getByLabel("Цель или верхний предел").fill("1");
  await editor.getByRole("button", { name: "Сохранить привычку" }).click();
  await page.locator("#habitsView .habit-row summary").click();
  await page.getByRole("button", { name: "Запустить таймер", exact: true }).click();
  const focus = page.locator("#focusView");
  await focus.getByRole("button", { name: "Начать" }).click();
  await page.clock.fastForward(61_000);
  await expect(focus.locator(".focus-phase")).toHaveText("Сеанс завершён");
  await page.locator('.rail [data-view="habits"]').click();
  const mark = page.locator("#habitsView .habit-row .habit-mark");
  await expect(mark).toHaveText("1/1");
  await page.reload();
  await page.locator('.rail [data-view="habits"]').click();
  await expect(mark).toHaveText("1/1");
  await page.locator('.rail [data-view="focus"]').click();
  await focus.getByText("История сеансов", { exact: true }).click();
  await expect(focus.locator("[data-focus-session]")).toHaveCount(1);
  await focus.getByRole("button", { name: "Удалить сеанс" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Удалить", exact: true }).click();
  await page.locator('.rail [data-view="habits"]').click();
  await expect(mark).toHaveText("–/1");
});

test("Pomodoro advances through rest without counting it as work", async ({ page }) => {
  await page.clock.install();
  await page.locator('.rail [data-view="focus"]').click();
  const focus = page.locator("#focusView");
  await focus.getByRole("button", { name: "Помидор", exact: true }).click();
  await focus.getByText("Настройки", { exact: true }).click();
  await focus.getByLabel("Работа, мин", { exact: true }).fill("1");
  await focus.getByLabel("Длительный перерыв, мин", { exact: true }).fill("1");
  await focus.getByLabel("Рабочие интервалы", { exact: true }).fill("1");
  await focus.getByRole("button", { name: "Начать" }).click();
  await page.clock.fastForward(61_000);
  await expect(focus.locator(".focus-phase")).toHaveText("Длительный перерыв");
  await expect(focus.getByRole("button", { name: "Начать" })).toBeVisible();
  await focus.getByRole("button", { name: "Начать" }).click();
  await page.clock.fastForward(61_000);
  await expect(focus.locator(".focus-phase")).toHaveText("Концентрация · 1 / 1");
  await focus.getByText("История сеансов", { exact: true }).click();
  await expect(focus.locator("[data-focus-session]")).toHaveCount(1);
  await expect(focus.locator("ol h3")).toContainText("Помидоры 1");
});

test("Pomodoro stops at the cycle boundary and lets the user start again", async ({ page }) => {
  await page.clock.install();
  await page.locator('.rail [data-view="focus"]').click();
  const focus = page.locator("#focusView");
  await focus.getByRole("button", { name: "Помидор", exact: true }).click();
  await focus.getByText("Настройки", { exact: true }).click();
  await expect(focus.getByText("Автоматические переходы действуют до конца текущего цикла.", { exact: false })).toBeVisible();
  await focus.getByLabel("Работа, мин", { exact: true }).fill("1");
  await focus.getByLabel("Длительный перерыв, мин", { exact: true }).fill("1");
  await focus.getByLabel("Рабочие интервалы", { exact: true }).fill("1");
  await focus.getByLabel("Автоматически начинать перерыв", { exact: true }).check();
  await focus.getByLabel("Автоматически начинать работу", { exact: true }).check();
  const start = focus.getByRole("button", { name: "Начать", exact: true });
  await start.click();
  await page.clock.fastForward(61_000);
  await expect(focus.locator(".focus-phase")).toHaveText("Длительный перерыв");
  await expect(start).toHaveCount(0);
  await page.clock.fastForward(61_000);
  await expect(start).toBeVisible();
  await expect(focus.locator(".focus-phase")).toHaveText("Концентрация · 1 / 1");
  await start.click();
  await expect(focus.getByRole("button", { name: "Пауза", exact: true })).toBeVisible();
});

test("a running session cannot credit a habit after its period is restarted", async ({ page }) => {
  await page.clock.install();
  await page.locator('.rail [data-view="habits"]').click();
  await page.getByRole("button", { name: "Создать привычку" }).click();
  const editor = page.locator(".habit-dialog[open]");
  await editor.getByLabel("Название", { exact: true }).fill("Практика");
  await editor.getByLabel("Тип отслеживания").selectOption("duration");
  await editor.getByLabel("Цель или верхний предел").fill("1");
  await editor.getByRole("button", { name: "Сохранить привычку" }).click();
  await page.locator("#habitsView .habit-row summary").click();
  await page.getByRole("button", { name: "Запустить таймер", exact: true }).click();
  const focus = page.locator("#focusView");
  await focus.getByRole("button", { name: "Начать" }).click();
  await page.clock.fastForward(1000);
  await page.evaluate(() => {
    const repo = (window as any).__segodnyaOrganizer.repository;
    const { habitId } = repo.entities().find((entry: any) => entry.organizerFeature === "habit");
    const day = new Intl.DateTimeFormat("sv-SE").format(new Date());
    repo.patch("habit-period:" + habitId + ":test-reset", "assignment", {
      organizerFeature: "habitPeriod", habitId, habitDate: day, habitPeriod: "test-reset", habitResetAt: Date.now(), habitClearHistory: true,
    });
  });
  await page.clock.fastForward(61_000);
  await expect(focus.locator(".focus-phase")).toHaveText("Сеанс завершён");
  await page.locator('.rail [data-view="habits"]').click();
  await expect(page.locator("#habitsView .habit-row .habit-mark")).toHaveText("–/1");
  await page.locator('.rail [data-view="focus"]').click();
  await focus.getByText("История сеансов", { exact: true }).click();
  await expect(focus.locator("[data-focus-session]")).toHaveCount(1);
});
