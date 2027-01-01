import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

test("enables the app password lock and requires it after reopening", async ({ page }) => {
  await page.goto("/settings");
  await page.getByLabel("Способ разблокировки").selectOption("password");
  await page.getByLabel("Пароль приложения").fill("segodnya-test-pass");
  await page.getByLabel("Повтори пароль").fill("segodnya-test-pass");
  await page.getByRole("button", { name: "Включить блокировку" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Блокировка включена" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Сегодня заблокировано" })).toBeVisible();
  await page.getByLabel("Пароль").fill("segodnya-test-pass");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(page.getByRole("heading", { name: "Настройки" })).toBeVisible();
});

test("sets and verifies a graphical app lock", async ({ page }) => {
  await page.goto("/settings");
  await page.getByLabel("Способ разблокировки").selectOption("pattern");
  for (const dot of ["1", "2", "3", "4"]) await page.getByRole("button", { name: `Точка ${dot}` }).first().click();
  for (const dot of ["1", "2", "3", "4"]) await page.getByRole("button", { name: `Точка ${dot}` }).last().click();
  await page.getByRole("button", { name: "Включить блокировку" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Блокировка включена" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Сегодня заблокировано" })).toBeVisible();
  for (const dot of ["1", "2", "3", "4"]) await page.getByRole("button", { name: `Точка ${dot}` }).click();
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(page.getByRole("heading", { name: "Настройки" })).toBeVisible();
});

test("creates in Today and keeps task state after completion undo and reload", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Сегодня", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".home-sync-status")).toContainText("Локально");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Подготовить документы для встречи");
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await page.getByLabel("Дата").fill(date);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(
    page.getByRole("button", {
      name: "Подготовить документы для встречи",
      exact: true,
    }),
  ).toBeVisible();
  const progress = page.getByRole("region", { name: "Прогресс дня" });
  await expect(progress).toContainText("Дела");
  await expect(progress).toContainText("0 / 1");
  await expect(progress).toContainText("Привычки");
  await expect(progress).toContainText("Фокус");
  await page
    .getByRole("button", {
      name: "Выполнить Подготовить документы для встречи",
    })
    .click();
  await expect(page.getByText("Задача выполнена")).toBeVisible();
  const completedToggle = page.getByRole("button", { name: /Выполнено сегодня/ });
  await expect(completedToggle).toHaveAttribute("aria-expanded", "false");
  await completedToggle.click();
  await expect(completedToggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Подготовить документы для встречи", exact: true })).toBeVisible();
  await completedToggle.click();
  await page.getByRole("button", { name: "Отменить" }).click();
  await expect(
    page.getByRole("button", {
      name: "Выполнить Подготовить документы для встречи",
    }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Подготовить документы для встречи", exact: true }),
  ).toBeVisible();
});

test("shows a gentle reminder when more than three tasks are marked as today's highlights", async ({ page }) => {
  await page.goto("/");
  for (const title of ["Главное первое", "Главное второе", "Главное третье", "Главное четвёртое"]) {
    await page.getByRole("button", { name: "Добавить дело" }).first().click();
    await page.getByLabel("Название").fill(title);
    await page.getByLabel("Главное сегодня").check();
    await page.getByRole("button", { name: "Сохранить" }).click();
  }
  await expect(page.getByRole("heading", { name: "Главное", exact: true })).toBeVisible();
  await expect(page.getByText("В главном списке больше трёх дел — попробуй оставить самое важное.")).toBeVisible();
  await expect(page.getByText("Это дело отмечено как главное на сегодня.")).toBeVisible();
  await expect(page.getByText("Следующее: Главное второе")).toBeVisible();
  await page.getByRole("button", { name: "Не сейчас" }).click();
  await expect(page.getByRole("heading", { name: "Главное второе", exact: true })).toBeVisible();
});

test("captures an undated task in Inbox and moves it to Today", async ({
  page,
}) => {
  await page.goto("/inbox");
  await page
    .getByRole("textbox", { name: "Быстро добавить задачу" })
    .fill("Позвонить в клинику");
  await page.getByRole("button", { name: "Добавить во входящие" }).click();
  await expect(
    page.getByRole("button", { name: "Позвонить в клинику", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Действия: Позвонить в клинику" })
    .click();
  await page.getByRole("button", { name: "На сегодня" }).click();
  await expect(page.getByText("Во входящих ничего нет")).toBeVisible();
  await expect(page.getByText("Перенесено: сегодня")).toBeVisible();
  await page.getByRole("button", { name: "Отменить" }).click();
  await expect(
    page.getByRole("button", { name: "Позвонить в клинику", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Действия: Позвонить в клинику" })
    .click();
  await page.getByRole("button", { name: "На сегодня" }).click();
  await expect(page.getByText("Во входящих ничего нет")).toBeVisible();
  await page.getByRole("link", { name: "Сегодня" }).first().click();
  await expect(page.getByRole("button", { name: "Позвонить в клинику", exact: true })).toBeVisible();
});

test("reviews Inbox one item at a time with direct decisions", async ({ page }) => {
  await page.goto("/inbox");
  await page.getByLabel("Быстро добавить задачу").fill("Разобрать страховку");
  await page.getByRole("button", { name: "Добавить во входящие" }).click();
  const review = page.getByRole("region", { name: "Разобрать входящие" });
  await expect(review).toContainText("Разобрать страховку");
  await expect(review.getByRole("button", { name: "Сегодня" })).toBeVisible();
  await expect(review.getByRole("button", { name: "Проект / детали" })).toBeVisible();
  await expect(review.getByRole("button", { name: "Когда-нибудь" })).toBeVisible();
  await review.getByRole("button", { name: "Когда-нибудь" }).click();
  await expect(page.getByText("Отложено на когда-нибудь")).toBeVisible();
  await expect(page.getByText("Во входящих ничего нет")).toBeVisible();
  await page.getByRole("button", { name: "Отменить" }).click();
  await expect(page.getByRole("region", { name: "Разобрать входящие" })).toContainText("Разобрать страховку");
});

test("supports N F T keyboard shortcuts outside text fields", async ({ page }) => {
  await page.goto("/tasks");
  await expect(page.getByRole("heading", { name: "Дела" })).toBeVisible();
  await page.getByRole("link", { name: "Дела" }).focus();
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("f");
  await expect(page).toHaveURL(/\/focus$/);
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("n");
  await expect(page.getByRole("form", { name: "Новая задача" })).toBeVisible();
  await page.getByLabel("Закрыть").click();
});

test("reorders today's tasks and keeps the order after reload", async ({ page }) => {
  await page.goto("/");
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  for (const title of ["Первое дело", "Второе дело"]) {
    await page.getByRole("button", { name: "Добавить дело" }).first().click();
    await page.getByLabel("Название").fill(title);
    await page.getByLabel("Дата").fill(date);
    await page.getByRole("button", { name: "Сохранить" }).click();
  }
  const rows = page.locator(".task-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Первое дело");
  await page.getByRole("button", { name: "Действия: Первое дело" }).click();
  await page.getByRole("button", { name: "Переместить ниже" }).click();
  await expect(rows.nth(0)).toContainText("Второе дело");
  await expect(rows.nth(1)).toContainText("Первое дело");
  await rows.nth(1).dragTo(rows.nth(0));
  await expect(rows.nth(0)).toContainText("Первое дело");
  await expect(rows.nth(1)).toContainText("Второе дело");
  await page.reload();
  await expect(rows.nth(0)).toContainText("Первое дело");
  await expect(rows.nth(1)).toContainText("Второе дело");
});

test("offers concrete rescheduling actions when today's planned workload is over eight hours", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Разгрузить расписание");
  await page.getByLabel("Длительность, мин").fill("540");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { name: "В плане больше 8 часов" })).toBeVisible();
  await page.getByRole("button", { name: "Разгрузить день" }).click();
  const unload = page.getByLabel("Разгрузка дня");
  await expect(unload.getByText("Разгрузить расписание · 540 мин")).toBeVisible();
  await unload.getByRole("button", { name: "На завтра" }).click();
  await expect(page.getByRole("heading", { name: "В плане больше 8 часов" })).toHaveCount(0);
  await page.getByRole("link", { name: "Дела" }).click();
  await page.getByLabel("Список").selectOption("upcoming");
  await expect(page.getByText("Разгрузить расписание", { exact: true })).toBeVisible();
});

test("quick capture with Enter clears the input after saving", async ({ page }) => {
  await page.goto("/inbox");
  const input = page.getByRole("textbox", { name: "Быстро добавить задачу" });
  await input.fill("Проверить быстрое добавление клавишей Enter");
  await input.press("Enter");
  await expect(
    page.getByRole("button", {
      name: "Проверить быстрое добавление клавишей Enter",
      exact: true,
    }),
  ).toBeVisible();
  await expect(input).toHaveValue("");
});

test("voice input fills the quick-capture field with a recognized task", async ({ page }) => {
  await page.addInitScript(() => {
    class MockRecognition {
      lang = "";
      onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      start() { this.onresult?.({ results: [[{ transcript: "Записаться к стоматологу" }]] }); }
    }
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: MockRecognition });
  });
  await page.goto("/inbox");
  await page.getByRole("button", { name: "Надиктовать задачу" }).click();
  await expect(page.getByRole("textbox", { name: "Быстро добавить задачу" })).toHaveValue("Записаться к стоматологу");
});

test("production app shell reloads offline after first visit", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return;
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "Входящие" })).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Входящие" })).toBeVisible();
  await expect(page.getByText("Во входящих ничего нет")).toBeVisible();
});

test("shows the newer release and the web update action in Settings", async ({ page }) => {
  const installedRelease = JSON.parse(readFileSync(join(process.cwd(), "public/version.json"), "utf8")) as { versionName: string; versionCode: number };
  const [major, minor, patch] = installedRelease.versionName.split(".").map(Number);
  const nextVersion = `${major}.${minor}.${patch + 1}`;
  await page.route("https://app.segodnya.example/version.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        versionName: nextVersion,
        versionCode: installedRelease.versionCode + 1,
        androidApkUrl: `https://app.segodnya.example/downloads/segodnya-android-${nextVersion}.zip`,
        releaseNotes: "Проверка обновления веб-версии.",
      }),
    }),
  );

  await page.goto("/settings");
  await page.getByRole("button", { name: "Проверить обновление" }).click();
  await expect(page.getByText(new RegExp(`Доступна версия ${nextVersion.replaceAll(".", "\\.")}`))).toBeVisible();
  await expect(page.getByRole("button", { name: "Проверить и обновить веб-версию" })).toBeVisible();
  await expect(page.getByText("Проверка обновления веб-версии.")).toBeVisible();
});

test("keeps task, habit, Focus, and weekly planning changes made offline", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    if ("serviceWorker" in navigator) await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);

  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Офлайн дело");
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await page.getByLabel("Дата").fill(date);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("button", { name: "Выполнить Офлайн дело" })).toBeVisible();
  await page.locator(".task-title-button").filter({ hasText: "Офлайн дело" }).click();
  await page.getByLabel("Название").fill("Офлайн дело изменено");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "Выполнить Офлайн дело изменено" }).click();
  await expect(page.getByText("Задача выполнена")).toBeVisible();

  await page.getByRole("link", { name: "Привычки" }).click();
  await page.getByLabel("Новая привычка").fill("Офлайн привычка");
  await page.getByRole("button", { name: "Добавить привычку" }).click();
  await page.getByRole("button", { name: "Отметить Офлайн привычка" }).click();
  await expect(page.getByRole("button", { name: "Отменить Офлайн привычка" })).toBeVisible();

  await page.getByRole("link", { name: "План" }).click();
  await page.getByLabel("Новый результат недели").fill("Офлайн результат недели");
  await expect(page.getByRole("button", { name: "Добавить результат" })).toBeEnabled();
  await page.getByRole("button", { name: "Добавить результат" }).click();
  await expect(page.getByText("Офлайн результат недели", { exact: true })).toBeVisible();

  await page.goto("/focus");
  await page.getByRole("button", { name: "Начать", exact: true }).click();
  await expect(page.getByRole("button", { name: "Завершить" })).toBeVisible();
  await page.getByRole("button", { name: "Завершить" }).click();
  await page.getByRole("button", { name: "Сохранить и завершить" }).click();
  await expect(page.getByText(/минут сохранено в истории/)).toBeVisible();

  await page.reload();
  await expect(page.locator(".trash-row").filter({ hasText: "Без привязки" })).toBeVisible();
  await page.goto("/plan");
  await expect(page.getByText("Офлайн результат недели", { exact: true })).toBeVisible();
  await page.goto("/habits");
  await expect(page.getByRole("button", { name: "Отменить Офлайн привычка" })).toBeVisible();
  await page.goto("/");
  const completedToggle = page.getByRole("button", { name: /Выполнено сегодня/ });
  await expect(completedToggle).toBeVisible();
  await completedToggle.click();
  await expect(page.getByRole("button", { name: "Офлайн дело изменено", exact: true })).toBeVisible();
});

test("adds task steps before the task is first saved", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Подготовить поездку");
  const stepInput = page.getByPlaceholder("Добавить шаг");
  await stepInput.fill("Проверить документы");
  await stepInput.press("Enter");
  await expect(page.getByText("Проверить документы", { exact: true })).toBeVisible();
  await stepInput.fill("Зарядить телефон");
  await page.locator(".step-add").getByRole("button").click();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "Подготовить поездку", exact: true }).click();
  await expect(page.getByText("Проверить документы", { exact: true })).toBeVisible();
  await expect(page.getByText("Зарядить телефон", { exact: true })).toBeVisible();
});

test("mobile global add opens choices for task habit project and goal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(page.getByRole("menu", { name: "Что добавить" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Дело" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Привычку" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Проект" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Цель" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Проект" }).click();
  await expect(page).toHaveURL(/\/plan\?tab=projects/);
});

test("keeps deadline independent, saves steps, and restores a deleted task", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Согласовать встречу");
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await page.getByLabel("Дата").fill(today);
  await page.getByLabel("Дедлайн").fill("2026-10-02");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page
    .locator(".task-title-button")
    .filter({ hasText: "Согласовать встречу" })
    .click();
  await expect(page.getByLabel("Дата")).toHaveValue(today);
  await expect(page.getByLabel("Дедлайн")).toHaveValue("2026-10-02");
  await page.getByPlaceholder("Добавить шаг").fill("Подготовить время");
  await page.getByPlaceholder("Добавить шаг").press("Enter");
  await expect(
    page.getByText("Подготовить время", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page
    .locator(".task-title-button")
    .filter({ hasText: "Согласовать встречу" })
    .click();
  await expect(
    page.getByText("Подготовить время", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Отмена" }).click();
  await page
    .getByRole("button", { name: "Действия: Согласовать встречу" })
    .click();
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.getByText("Задача удалена")).toBeVisible();
  await page.getByRole("button", { name: "Отменить" }).click();
  await page
    .getByRole("button", { name: "Действия: Согласовать встречу" })
    .click();
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await page.getByRole("link", { name: /Дела/ }).first().click();
  await page
    .getByRole("button", { name: "Восстановить Согласовать встречу" })
    .click();
  await expect(
    page
      .locator(".task-title-button")
      .filter({ hasText: "Согласовать встречу" }),
  ).toBeVisible();
});

test("desktop and phone layouts fit and keep a long Russian task readable", async ({
  page,
}) => {
  mkdirSync(join(process.cwd(), "screenshots"), { recursive: true });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  const title =
    "Подготовить и отправить полный пакет документов для планирования следующей недели";
  await page.getByLabel("Название").fill(title);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(
    page.getByRole("button", { name: title, exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: join(process.cwd(), "screenshots", "today-desktop.png"),
    fullPage: true,
  });

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
    await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
    const row = page.locator(".task-row").filter({ hasText: title });
    const titleBox = await row.locator(".task-title").boundingBox();
    expect(titleBox?.width).toBeGreaterThan(220);
    if (width === 390)
      await page.screenshot({
        path: join(process.cwd(), "screenshots", "today-mobile.png"),
        fullPage: true,
      });
  }

  await page.getByRole("button", { name: title, exact: true }).click();
  await page.getByLabel("Название").click();
  await page.setViewportSize({ width: 390, height: 520 });
  const inputBox = await page.getByLabel("Название").boundingBox();
  expect(inputBox).not.toBeNull();
  expect(inputBox!.y + inputBox!.height).toBeLessThanOrEqual(520);
});

test("all text sizes fit phone, tablet, and desktop widths with a long Russian task", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  const title = "Подготовить подробный план публикации и проверить материалы перед запуском";
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill(title);
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await page.getByLabel("Дата").fill(date);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
  await page.goto("/settings");
  const routes = ["/", "/inbox", "/tasks", "/habits", "/focus", "/plan?tab=week", "/overview", "/settings"];
  const horizontalOverflow = () => page.evaluate(() => Array.from(document.querySelectorAll("body *"))
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .filter(({ element, rect }) => rect.width > 0 && !element.closest(".week-strip") && (rect.left < -1 || rect.right > window.innerWidth + 1))
    .slice(0, 8)
    .map(({ element, rect }) => ({ tag: element.tagName, className: typeof element.className === "string" ? element.className : "", text: element.textContent?.trim().slice(0, 48), left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) })));
  const viewports = [
    { width: 360, height: 800, label: "phone 360" },
    { width: 390, height: 844, label: "phone 390" },
    { width: 430, height: 932, label: "phone 430" },
    { width: 768, height: 1024, label: "tablet" },
    { width: 1366, height: 900, label: "desktop" },
  ];
  for (const size of ["normal", "large", "very-large"] as const) {
    await page.getByLabel("Размер текста").selectOption(size);
    await page.getByLabel("Тема").selectOption("light");
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const route of routes) {
        await page.goto(route);
        await page.locator(".content").waitFor();
        expect(await horizontalOverflow(), `${route} overflows at ${size} text size on ${viewport.label}`).toEqual([]);
      }
      await page.goto("/");
      await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
    }
    await page.goto("/settings");
  }
  await page.setViewportSize({ width: 360, height: 800 });
  for (const theme of ["dark", "system"] as const) {
    await page.emulateMedia({ colorScheme: theme === "system" ? "dark" : "light" });
    await page.getByLabel("Тема").selectOption(theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    for (const route of routes) {
      await page.goto(route);
      await page.locator(".content").waitFor();
      await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("dark");
      expect(await horizontalOverflow(), `${route} overflows in ${theme} theme`).toEqual([]);
    }
    await page.goto("/settings");
  }
});

test("restores a versioned backup after downloading a safety copy", async ({ page }) => {
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const now = new Date().toISOString();
  const payload = {
    app: "segodnya",
    backupVersion: 1,
    schemaVersion: 5,
    exportedAt: now,
    settings: [{ id: "main", theme: "system", textSize: "normal" }],
    tasks: [{
      id: "backup-restore-e2e", title: "Дело из резервной копии", note: "", status: "active",
      scheduledDate: today, timeOfDay: null, scheduledTime: null, someday: false, deadline: null,
      priority: "none", isDailyHighlight: false, estimatedMinutes: null, projectId: null, goalId: null,
      areaId: null, recurrenceRule: null, recurrenceSourceId: null, reminderId: null, userId: "old-account",
      deviceId: null, order: Date.now(), createdAt: now, updatedAt: now, completedAt: null,
      rescheduleCount: 0, lastRescheduledAt: null, deletedAt: null, version: 1,
    }],
    steps: [], habits: [], habitEntries: [], focusSessions: [], projects: [], goals: [], areas: [],
    dailyPlans: [], weeklyPlans: [], weeklyOutcomes: [], reviews: [], reminders: [],
  };

  await page.goto("/settings");
  await page.getByLabel("Выбрать копию", { exact: true }).setInputFiles({
    name: "segodnya-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(payload)),
  });
  await expect(page.getByText(/Проверенная копия · segodnya-backup.json/)).toBeVisible();
  await expect(page.getByText(/1 записей · схема 5/)).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  const safetyCopy = page.waitForEvent("download");
  await page.getByRole("button", { name: "Восстановить выбранную копию" }).click();
  expect((await safetyCopy).suggestedFilename()).toContain("segodnya-backup-before-restore-");
  await expect(page.getByText(/Копия восстановлена: 1 записей/)).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Дело из резервной копии", exact: true })).toBeVisible();

  const legacyDate = "2026-09-28T12:00:00.000Z";
  const legacyPayload = {
    schemaVersion: 2,
    exportedAt: legacyDate,
    tasks: [{ id: "legacy-v2-restore-e2e", title: "Дело из старой копии", note: "Экспорт 0.1.0", status: "active", scheduledDate: today, deadline: null, priority: "medium", isDailyHighlight: false, estimatedMinutes: null, order: 0, createdAt: legacyDate, updatedAt: legacyDate, completedAt: null, deletedAt: null, version: 1 }],
    steps: [{ id: "legacy-v2-restore-step", taskId: "legacy-v2-restore-e2e", title: "Старый шаг", completed: false, order: 0, createdAt: legacyDate, updatedAt: legacyDate }],
  };
  await page.goto("/settings");
  await page.getByLabel("Выбрать копию", { exact: true }).setInputFiles({ name: "segodnya-backup-v0.1.0.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(legacyPayload)) });
  await expect(page.getByText(/Это ранняя копия «Сегодня»/)).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  const legacySafetyCopy = page.waitForEvent("download");
  await page.getByRole("button", { name: "Восстановить выбранную копию" }).click();
  expect((await legacySafetyCopy).suggestedFilename()).toContain("segodnya-backup-before-restore-");
  await expect(page.getByText(/Копия восстановлена: 2 записей/)).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Дело из старой копии", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Дело из резервной копии", exact: true })).toHaveCount(0);
});

test("previews and cancels a backup restore without changing local data", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Не удалять при отмене восстановления");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.goto("/settings");
  const now = new Date().toISOString();
  const payload = {
    app: "segodnya", backupVersion: 1, schemaVersion: 5, exportedAt: now,
    settings: [{ id: "main", theme: "system", textSize: "normal" }],
    tasks: [], steps: [], habits: [], habitEntries: [], focusSessions: [], projects: [], goals: [], areas: [], dailyPlans: [], weeklyPlans: [], weeklyOutcomes: [], reviews: [], reminders: [],
  };
  await page.getByLabel("Выбрать копию", { exact: true }).setInputFiles({ name: "empty-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(payload)) });
  await expect(page.getByText(/Проверенная копия · empty-backup.json/)).toBeVisible();
  await page.getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Восстановление отменено" })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Не удалять при отмене восстановления", exact: true })).toBeVisible();
});

test("records a habit and shows its dated history", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-09-27T12:00:00") });
  await page.goto("/");
  await page.getByRole("link", { name: "Привычки" }).click();
  await page.getByRole("textbox", { name: "Новая привычка" }).fill("Прогулка каждый день");
  await page.getByRole("button", { name: "Добавить привычку" }).click();
  await expect(page.getByRole("button", { name: "Отметить Прогулка каждый день" })).toBeVisible();
  await page.clock.fastForward("48:00:00");
  await expect(page.getByLabel("Дата отметки привычек")).toHaveValue("2026-09-29");
  await page.getByLabel("Дата отметки привычек").fill("2026-09-28");
  await expect(page.getByRole("heading", { name: "Отметка за дату" })).toBeVisible();
  await page.getByRole("button", { name: "Отметить Прогулка каждый день" }).click();
  await page.getByRole("button", { name: /История и статистика/ }).click();
  const history = page.getByRole("list", { name: "История привычки «Прогулка каждый день»" });
  await expect(history).toBeVisible();
  await expect(history.getByText("Выполнено")).toBeVisible();
  await expect(history.locator("time")).toHaveCount(1);
  await expect(history.locator("time")).toHaveText("2026-09-28");
});

test("edits a habit schedule without rewriting its earlier active days", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-09-28T12:00:00") });
  await page.goto("/habits");
  await page.getByRole("textbox", { name: "Новая привычка" }).fill("Прогулка по расписанию");
  await page.getByRole("button", { name: "Добавить привычку" }).click();
  await page.getByRole("button", { name: "Отметить Прогулка по расписанию" }).click();
  await page.clock.fastForward("24:00:00");
  await expect(page.getByLabel("Дата отметки привычек")).toHaveValue("2026-09-29");
  await page.getByRole("button", { name: /История и статистика/ }).click();
  await page.getByRole("button", { name: "Изменить" }).click();
  const editor = page.getByRole("form", { name: "Изменение привычки Прогулка по расписанию" });
  await editor.getByLabel("Расписание привычки Прогулка по расписанию").selectOption("selectedWeekdays");
  await editor.getByLabel("Чт").check();
  await editor.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect(page.getByRole("button", { name: "Отметить Прогулка по расписанию" })).toHaveCount(0);

  await page.getByLabel("Дата отметки привычек").fill("2026-09-28");
  await expect(page.getByRole("button", { name: "Отменить Прогулка по расписанию" })).toBeVisible();
  const records = page.getByRole("list", { name: "История привычки «Прогулка по расписанию»" });
  await expect(records.getByText("Выполнено")).toBeVisible();
  await expect(records.locator("time")).toHaveText("2026-09-28");
});

test("closes the day after showing task, habit, and focus totals", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Спланировать день", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Начало дня" })).toBeVisible();
  await page.getByRole("button", { name: "Начать день" }).click();
  await expect(page.getByRole("heading", { name: "Начало дня" })).toHaveCount(0);
  await page.getByRole("button", { name: "Завершить день" }).click();
  await expect(page.getByRole("heading", { name: "Итоги дня" })).toBeVisible();
  await expect(page.getByText(/дел выполнено · .* привычек отмечено · .* мин в фокусе/)).toBeVisible();
  await page.getByRole("button", { name: "Сохранить завершение дня" }).click();
  await expect(page.getByText("День завершён.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("День завершён.")).toBeVisible();
});

test("Focus pauses, resumes, completes early, and restores the session after reload", async ({ page }) => {
  await page.goto("/focus");
  await page.getByRole("button", { name: "Начать", exact: true }).click();
  await expect(page.getByText(/Фокус идёт/)).toBeVisible();
  await page.getByRole("button", { name: "Пауза" }).click();
  await expect(page.getByText("Пауза", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page.getByText(/Фокус идёт/)).toBeVisible();
  await page.getByRole("button", { name: "Завершить" }).click();
  await page.getByRole("button", { name: "Сохранить и завершить" }).click();
  await expect(page.getByRole("heading", { name: "Фокус завершён" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "История" })).toBeVisible();
  await expect(page.getByText("Без привязки", { exact: true }).last()).toBeVisible();
});

test("automatically completes an expired Focus and restores it after reopening", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-09-29T12:00:00") });
  await page.goto("/focus");
  await page.getByLabel("Режим").selectOption("custom");
  await page.getByRole("spinbutton", { name: "Минут" }).fill("1");
  await page.getByRole("button", { name: "Начать", exact: true }).click();
  await expect(page.getByText(/Фокус идёт/)).toBeVisible();

  await page.clock.runFor(61_000);
  await expect(page.getByRole("heading", { name: "Фокус завершён" })).toBeVisible();
  await expect(page.getByText("1 минут сохранено в истории.")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Фокус завершён" })).toBeVisible();
  await expect(page.getByText("1 минут сохранено в истории.")).toBeVisible();
});

test("updates the Today date after midnight without restarting", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-09-29T23:59:00") });
  await page.goto("/");
  const date = page.locator(".page-heading .eyebrow").first();
  const before = await date.textContent();
  await page.clock.fastForward(120_000);
  await expect(date).not.toHaveText(before ?? "");
});

test("opens global search with Ctrl+K and finds a task by its note", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Подготовить поездку");
  await page.getByLabel("Заметка").fill("Проверить расписание поездов");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Поиск по Сегодня" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Поиск по всем разделам" }).fill("расписание поездов");
  await dialog.getByRole("button", { name: /Подготовить поездку/ }).click();
  await expect(page.getByRole("form", { name: "Изменить задачу" })).toBeVisible();
  await expect(page.getByLabel("Название")).toHaveValue("Подготовить поездку");
});

test("configures a weekly task interval, weekdays, end date and after-completion mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Поливать растения");
  await page.getByLabel("Повтор").selectOption("weekly");
  await page.getByLabel("Повторять каждые").fill("2");
  await page.getByLabel("Пн").check();
  await page.getByRole("checkbox", { name: "Ср", exact: true }).check();
  await page.getByLabel("Повторять до").fill("2026-12-31");
  await page.getByLabel("Отсчитывать интервал после выполнения").check();
  await expect(page.getByLabel("Повторять каждые")).toHaveValue("2");
  await expect(page.getByLabel("Пн")).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Ср", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.locator(".task-title", { hasText: "Поливать растения" })).toBeVisible();
});

test("creates the next recurring task only after completing the current occurrence", async ({ page }) => {
  await page.goto("/");
  const today = await page.evaluate(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  });
  const tomorrow = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  });
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Принимать витамины");
  await page.getByLabel("Дата").fill(today);
  await page.getByLabel("Повтор").selectOption("daily");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("button", { name: "Выполнить Принимать витамины" })).toBeVisible();
  await page.getByRole("button", { name: "Выполнить Принимать витамины" }).click();
  await page.getByRole("link", { name: /Дела/ }).first().click();
  await page.getByLabel("Список").selectOption("upcoming");
  await expect(page.getByRole("button", { name: /^Принимать витамины/ })).toBeVisible();
  await page.getByRole("button", { name: "Действия: Принимать витамины" }).click();
  await page.getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByLabel("Дата")).toHaveValue(tomorrow);
});

test("edits goal and project details from the Plan workspace", async ({ page }) => {
  await page.goto("/plan?tab=areas");
  await page.getByRole("textbox", { name: "Название" }).fill("Здоровье");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.locator(".entity-card").filter({ hasText: "Здоровье" })).toBeVisible();

  await page.goto("/plan?tab=goals");
  await expect(page.getByLabel("Сфера цели")).toContainText("Здоровье");
  await page.getByLabel("Сфера цели").selectOption({ label: "Здоровье" });
  await page.getByRole("textbox", { name: "Название" }).fill("Здоровье");
  await page.getByRole("button", { name: "Добавить" }).click();
  await page.getByRole("button", { name: "Редактировать цель Здоровье" }).click();
  await page.getByRole("textbox", { name: "Название цели Здоровье" }).fill("Сильное здоровье");
  await page.getByRole("textbox", { name: "Желаемый результат" }).fill("Регулярно двигаться");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Сильное здоровье", { exact: true })).toBeVisible();
  const goalStatus = page.getByLabel("Статус цели Сильное здоровье");
  await goalStatus.selectOption("archived");
  await expect(goalStatus).toHaveValue("archived");
  await goalStatus.selectOption("active");
  await expect(goalStatus).toHaveValue("active");
  const goalProgress = page.getByLabel("Прогресс цели Сильное здоровье");
  await goalProgress.selectOption("near_done");
  await expect(goalProgress).toHaveValue("near_done");

  await page.getByRole("button", { name: "Проекты", exact: true }).click();
  await page.getByLabel("Цель проекта").selectOption({ label: "Сильное здоровье" });
  await page.getByLabel("Сфера цели").selectOption({ label: "Здоровье" });
  await page.getByRole("textbox", { name: "Название" }).fill("Прогулки");
  await page.getByRole("button", { name: "Добавить" }).click();
  await page.getByRole("button", { name: "Редактировать проект Прогулки" }).click();
  await page.getByRole("textbox", { name: "Название проекта Прогулки" }).fill("Ежедневные прогулки");
  await page.getByRole("textbox", { name: "Описание проекта" }).fill("Выходить гулять каждый день");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Ежедневные прогулки", { exact: true })).toBeVisible();
  const project = page.locator(".entity-card").filter({ hasText: "Ежедневные прогулки" });
  await expect(project).toContainText("цель: Сильное здоровье");

  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Следующий шаг прогулок");
  await page.getByLabel("Проект").selectOption({ label: "Ежедневные прогулки" });
  await page.getByLabel("Цель").selectOption({ label: "Сильное здоровье" });
  await page.getByLabel("Сфера").selectOption({ label: "Здоровье" });
  await page.getByRole("button", { name: "Сохранить" }).click();

  await page.goto("/plan?tab=projects");
  const linkedProject = page.locator(".entity-card").filter({ hasText: "Ежедневные прогулки" });
  const projectStatus = linkedProject.getByLabel("Статус проекта Ежедневные прогулки");
  await expect(linkedProject).toContainText("0/1 дел выполнено");
  await expect(linkedProject).toContainText("Следующее действие: Следующий шаг прогулок");
  const linkedGoal = page.locator(".entity-card").filter({ hasText: "Сильное здоровье" });
  await expect(linkedGoal).toContainText("0/1 дел выполнено");
  await expect(linkedGoal).toContainText("Следующее действие: Следующий шаг прогулок");

  await projectStatus.selectOption("completed");
  const completionDialog = page.getByRole("dialog", { name: "В проекте остались активные дела" });
  await expect(completionDialog).toBeVisible();
  await expect(completionDialog).toContainText("Следующий шаг прогулок");
  await completionDialog.getByRole("button", { name: "Завершить проект и эти дела" }).click();
  await expect(projectStatus).toHaveValue("completed");

  await page.goto("/tasks");
  await page.getByLabel("Список").selectOption("completed");
  await expect(page.getByRole("button", { name: "Вернуть Следующий шаг прогулок" })).toBeVisible();
  await page.goto("/plan?tab=projects");
  await expect(linkedProject).toContainText("1/1 дел выполнено");
  await expect(linkedProject).not.toContainText("Следующее действие: Следующий шаг прогулок");
  await expect(linkedGoal).toContainText("1/1 дел выполнено");

  await linkedProject.getByRole("button", { name: "Архивировать проект Ежедневные прогулки" }).click();
  await expect(projectStatus).toHaveValue("archived");
  await expect(linkedProject).toBeVisible();
  await projectStatus.selectOption("active");
  await expect(projectStatus).toHaveValue("active");

  await page.getByRole("button", { name: "Сферы", exact: true }).click();
  const healthArea = page.locator(".entity-card").filter({ hasText: "Здоровье" });
  await expect(healthArea).toContainText("1 целей · 1 проектов · 1 дел");
  await page.getByRole("textbox", { name: "Название" }).fill("Дом");
  await page.getByRole("textbox", { name: "Значок сферы" }).fill("🏡");
  await page.getByRole("spinbutton", { name: "Порядок сферы" }).fill("3");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByText("🏡 Дом", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Редактировать сферу Дом" }).click();
  await page.getByRole("textbox", { name: "Название сферы Дом" }).fill("Дом и быт");
  await page.getByRole("textbox", { name: "Значок сферы при редактировании" }).fill("🏠");
  await page.getByRole("spinbutton", { name: "Порядок сферы при редактировании" }).fill("1");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("🏠 Дом и быт", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "В архив сферу Дом и быт" }).click();
  await expect(page.getByRole("button", { name: "Вернуть сферу Дом и быт" })).toBeVisible();
  await page.getByRole("button", { name: "Вернуть сферу Дом и быт" }).click();
  await expect(page.getByRole("button", { name: "В архив сферу Дом и быт" })).toBeVisible();
});

test("preserves archived area, goal, and project links while editing a task", async ({ page }) => {
  await page.goto("/plan?tab=areas");
  await page.getByRole("textbox", { name: "Название" }).fill("Профессия");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.locator(".entity-card").filter({ hasText: "Профессия" })).toBeVisible();

  await page.goto("/plan?tab=goals");
  await page.getByLabel("Сфера цели").selectOption({ label: "Профессия" });
  await page.getByRole("textbox", { name: "Название" }).fill("Выучить язык");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.locator(".entity-card").filter({ hasText: "Выучить язык" })).toBeVisible();

  await page.goto("/plan?tab=projects");
  await page.getByLabel("Цель проекта").selectOption({ label: "Выучить язык" });
  await page.getByLabel("Сфера цели").selectOption({ label: "Профессия" });
  await page.getByRole("textbox", { name: "Название" }).fill("Занятия языком");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.locator(".entity-card").filter({ hasText: "Занятия языком" })).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Пройти урок");
  const today = await page.evaluate(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  });
  await page.getByLabel("Дата").fill(today);
  await page.getByLabel("Проект").selectOption({ label: "Занятия языком" });
  await page.getByLabel("Цель").selectOption({ label: "Выучить язык" });
  await page.getByLabel("Сфера").selectOption({ label: "Профессия" });
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("button", { name: "Выполнить Пройти урок" })).toBeVisible();

  await page.goto("/plan?tab=areas");
  await page.getByRole("button", { name: "В архив сферу Профессия" }).click();
  await expect(page.getByRole("button", { name: "Вернуть сферу Профессия" })).toBeVisible();
  await page.goto("/plan?tab=goals");
  const goalStatus = page.getByLabel("Статус цели Выучить язык");
  await goalStatus.selectOption("archived");
  await expect(goalStatus).toHaveValue("archived");
  await page.goto("/plan?tab=projects");
  const projectStatus = page.getByLabel("Статус проекта Занятия языком");
  await projectStatus.selectOption("archived");
  await expect(projectStatus).toHaveValue("archived");

  await page.goto("/tasks");
  await page.getByLabel("Список").selectOption("all");
  await page.getByRole("button", { name: "Действия: Пройти урок" }).click();
  await page.getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByLabel("Проект")).not.toHaveValue("");
  await expect(page.getByLabel("Цель")).not.toHaveValue("");
  await expect(page.getByLabel("Сфера")).not.toHaveValue("");
  await expect(page.getByLabel("Проект").locator("option:checked")).toContainText("в архиве");
  await expect(page.getByLabel("Цель").locator("option:checked")).toContainText("в архиве");
  await expect(page.getByLabel("Сфера").locator("option:checked")).toContainText("в архиве");
  await page.getByLabel("Название").fill("Пройти урок сегодня");
  await page.getByRole("button", { name: "Сохранить" }).click();

  await page.getByRole("button", { name: "Действия: Пройти урок сегодня" }).click();
  await page.getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByLabel("Проект").locator("option:checked")).toContainText("в архиве");
  await expect(page.getByLabel("Цель").locator("option:checked")).toContainText("в архиве");
  await expect(page.getByLabel("Сфера").locator("option:checked")).toContainText("в архиве");
});

test("keeps missing planning links visible and intact when tasks and habits are edited", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Сегодня", exact: true })).toBeVisible();
  const orphanIds = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("segodnya-local");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const timestamp = new Date().toISOString();
    const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`;
    const taskId = "task-with-orphan-links";
    const habitId = "habit-with-orphan-links";
    const task = {
      id: taskId, title: "Дело с потерянными связями", note: "", status: "active", scheduledDate: today,
      timeOfDay: null, scheduledTime: null, someday: false, deadline: null, priority: "none", isDailyHighlight: false,
      estimatedMinutes: null, projectId: "missing-project-for-orphan-e2e", goalId: "missing-goal-for-orphan-e2e",
      areaId: "missing-area-for-orphan-e2e", recurrenceRule: null, recurrenceSourceId: null, reminderId: null,
      userId: null, deviceId: null, order: 1, createdAt: timestamp, updatedAt: timestamp, completedAt: null,
      rescheduleCount: 0, lastRescheduledAt: null, deletedAt: null, version: 1,
    };
    const habit = {
      id: habitId, title: "Привычка с потерянными связями", description: "", type: "boolean", targetValue: 1, unit: "",
      schedule: { mode: "daily" }, scheduleHistory: [], goalId: "missing-goal-for-orphan-e2e",
      areaId: "missing-area-for-orphan-e2e", status: "active", pausedUntil: null, timeOfDay: null, order: 1,
      userId: null, deviceId: null, createdAt: timestamp, updatedAt: timestamp, deletedAt: null, version: 1,
    };
    const transaction = db.transaction(["tasks", "habits"], "readwrite");
    transaction.objectStore("tasks").put(task);
    transaction.objectStore("habits").put(habit);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    const storedTask = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const read = db.transaction("tasks", "readonly").objectStore("tasks").get(taskId);
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    db.close();
    return { taskId, habitId, projectId: storedTask.projectId, goalId: storedTask.goalId, areaId: storedTask.areaId };
  });
  expect(orphanIds).toMatchObject({ projectId: "missing-project-for-orphan-e2e", goalId: "missing-goal-for-orphan-e2e", areaId: "missing-area-for-orphan-e2e" });

  await page.reload();
  await page.goto("/tasks");
  await page.getByLabel("Список").selectOption("all");
  await page.getByRole("button", { name: "Действия: Дело с потерянными связями" }).click();
  await page.getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByLabel("Проект").locator("option:checked")).toContainText("не найден");
  await expect(page.getByLabel("Цель").locator("option:checked")).toContainText("не найдена");
  await expect(page.getByLabel("Сфера").locator("option:checked")).toContainText("не найдена");
  await page.getByLabel("Название").fill("Дело с потерянными связями (проверка)");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "Действия: Дело с потерянными связями (проверка)" }).click();
  await page.getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByLabel("Проект").locator("option:checked")).toContainText("не найден");
  await expect(page.getByLabel("Цель").locator("option:checked")).toContainText("не найдена");
  await expect(page.getByLabel("Сфера").locator("option:checked")).toContainText("не найдена");

  await page.goto("/habits");
  await page.getByRole("button", { name: "История и статистика" }).click();
  const habitCard = page.locator(".settings-card").filter({ hasText: "Привычка с потерянными связями" });
  await habitCard.getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByLabel("Цель привычки для связи Привычка с потерянными связями").locator("option:checked")).toContainText("не найдена");
  await expect(page.getByLabel("Сфера привычки для связи Привычка с потерянными связями").locator("option:checked")).toContainText("не найдена");
  await page.getByLabel("Название привычки Привычка с потерянными связями").fill("Привычка с потерянными связями (проверка)");
  await page.getByRole("button", { name: "Сохранить изменения" }).click();
  await page.getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByLabel("Цель привычки для связи Привычка с потерянными связями (проверка)").locator("option:checked")).toContainText("не найдена");
  await expect(page.getByLabel("Сфера привычки для связи Привычка с потерянными связями (проверка)").locator("option:checked")).toContainText("не найдена");
  expect(orphanIds).toMatchObject({ taskId: "task-with-orphan-links", habitId: "habit-with-orphan-links" });
});

test("persists separate notification category settings", async ({ page }) => {
  await page.goto("/settings");
  const tasks = page.getByRole("checkbox", { name: "Напоминания о делах" });
  const morning = page.getByRole("checkbox", { name: "Утреннее планирование" });
  await tasks.click();
  await expect(tasks).not.toBeChecked();
  await morning.click();
  await expect(morning).toBeChecked();
  await expect(page.getByText("Планирование системных уведомлений доступно в приложении Android.")).toBeVisible();
  await page.reload();
  await expect(tasks).not.toBeChecked();
  await expect(morning).toBeChecked();
});

test("lets users choose a persistent local guest mode", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Аккаунт и синхронизация" })).toBeVisible();
  await page.getByRole("button", { name: "Продолжить локально без аккаунта" }).click();
  await expect(page.getByText(/Гостевой режим включён/).first()).toBeVisible();
  await expect(page.getByText(/Локальная база: (готова|открывается)/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Гостевой режим включён/).first()).toBeVisible();
});

test("blocks legacy migration when the selected file has the wrong structure", async ({ page }) => {
  await page.goto("/settings");
  await page.locator('input[accept="application/json,.json"]').last().setInputFiles({
    name: "unrelated.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ unrelated: [] })),
  });
  await expect(page.getByRole("alert")).toContainText("В файле не найден список дел");
  await expect(page.getByRole("button", { name: "Сохранить копию и перенести" })).toBeDisabled();
});

test("cancels a valid legacy import from the preview without changing Today", async ({ page }) => {
  await page.goto("/settings");
  await page.locator('input[accept="application/json,.json"]').last().setInputFiles({
    name: "dela-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ state: { tasks: [{ id: "cancel-me", title: "Не импортировать" }] } })),
  });
  await expect(page.getByText("Предпросмотр импорта · Дела")).toBeVisible();
  await expect(page.getByRole("button", { name: "Сохранить копию и перенести" })).toBeEnabled();
  await page.getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Импорт отменён" })).toBeVisible();
  await page.goto("/");
  await expect(page.getByText("Не импортировать", { exact: true })).toHaveCount(0);
});

test("imports Dela tasks and Focus sessions linked to them", async ({ page }) => {
  const delaFile = {
    name: "dela-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      createdAt: 1780272000000,
      version: "1.4.0",
      state: { tasks: [{ id: "source-task-42", title: "Подготовить запуск", status: "В работе", done: false, manualRank: 2, today: true, steps: [{ id: "step-1", text: "Проверить сборку", done: true }] }], tombstones: {} },
    })),
  };
  await page.goto("/settings");
  const fileInput = page.locator('input[accept="application/json,.json"]').last();
  await fileInput.setInputFiles(delaFile);
  await expect(page.getByText("Предпросмотр импорта · Дела")).toBeVisible();
  await expect(page.getByText("1 дел · 0 привычек · 0 отметок · 0 сессий")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 1 дел, 0 привычек, 0 записей, 0 сессий" })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Подготовить запуск", exact: true })).toBeVisible();
  await page.goto("/settings");
  await fileInput.setInputFiles(delaFile);
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 0 дел, 0 привычек, 0 записей, 0 сессий" })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Подготовить запуск", exact: true })).toHaveCount(1);

  await page.goto("/settings");
  await page.getByLabel("Источник").selectOption("focus");
  const focusFile = {
    name: "focus-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      history: {
        "focus-session-42": { id: "focus-session-42", phase: "focus", taskId: "source-task-42", taskTitle: "Подготовить запуск", startedAt: 1780272000000, endedAt: 1780273500000, durationMs: 1500000 },
      },
    })),
  };
  await fileInput.setInputFiles(focusFile);
  await expect(page.getByText("Предпросмотр импорта · Focus")).toBeVisible();
  await expect(page.getByText("0 дел · 0 привычек · 0 отметок · 1 сессий")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 0 дел, 0 привычек, 0 записей, 1 сессий" })).toBeVisible();
  await page.goto("/settings");
  await page.getByLabel("Источник").selectOption("focus");
  await fileInput.setInputFiles(focusFile);
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 0 дел, 0 привычек, 0 записей, 0 сессий" })).toBeVisible();
  await page.goto("/focus");
  await expect(page.locator(".trash-row").filter({ hasText: "Подготовить запуск" })).toHaveCount(1);
});

test("imports real Habits log semantics and remains idempotent", async ({ page }) => {
  const file = {
    name: "habits-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      habits: { water: { name: "Вода", type: "count", target: 6, unit: "стаканов", schedule: { mode: "daily" } } },
      logs: {
        "water__2026-09-28": { habitId: "water", date: "invalid", value: 6 },
        "water__2026-09-27": { habitId: "water", date: "2026-09-27", value: 2 },
        "water__2026-09-26": { habitId: "water", date: "2026-09-26", status: "missed", value: 0 },
      },
    })),
  };
  await page.goto("/settings");
  await page.getByLabel("Источник").selectOption("habits");
  const fileInput = page.locator('input[accept="application/json,.json"]').last();
  await fileInput.setInputFiles(file);
  await expect(page.getByText("Предпросмотр импорта · Привычки")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 0 дел, 1 привычек, 3 записей, 0 сессий" })).toBeVisible();

  await fileInput.setInputFiles(file);
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 0 дел, 0 привычек, 0 записей, 0 сессий" })).toBeVisible();

  await page.goto("/habits");
  await page.getByRole("button", { name: /История и статистика/ }).click();
  const history = page.getByRole("list", { name: "История привычки «Вода»" });
  await expect(history.getByRole("listitem")).toHaveCount(3);
  await expect(history).toContainText("Выполнено");
  await expect(history).toContainText("Частично");
  await expect(history).toContainText("Пропущено");
});

test("imports array-shaped Habits and Focus backups with preview-matching counts", async ({ page }) => {
  const fileInput = page.locator('input[accept="application/json,.json"]').last();
  await page.goto("/settings");
  await page.getByLabel("Источник").selectOption("habits");
  await fileInput.setInputFiles({
    name: "habits-array-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ state: {
      habits: [{ id: "array-walk", name: "Прогулка", type: "count", target: 2 }],
      logs: [{ id: "array-walk-log", habitId: "array-walk", date: "2026-09-28", value: 2, status: "done" }],
    } })),
  });
  await expect(page.getByText("0 дел · 1 привычек · 1 отметок · 0 сессий")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 0 дел, 1 привычек, 1 записей, 0 сессий" })).toBeVisible();

  await page.getByLabel("Источник").selectOption("focus");
  await fileInput.setInputFiles({
    name: "focus-array-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ history: [
      { id: "array-focus-session", startedAt: Date.parse("2026-09-28T10:00:00Z"), endedAt: Date.parse("2026-09-28T10:25:00Z"), durationMs: 1500000 },
    ] })),
  });
  await expect(page.getByText("0 дел · 0 привычек · 0 отметок · 1 сессий")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить копию и перенести" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено: 0 дел, 0 привычек, 0 записей, 1 сессий" })).toBeVisible();
});

test("weekly review compares actual results with the planned outcomes and goals", async ({ page }) => {
  await page.goto("/plan?tab=week");
  await page.getByRole("textbox", { name: "Новый результат недели" }).fill("Закончить макет");
  await page.getByRole("button", { name: "Добавить результат" }).click();
  await page.getByRole("button", { name: "Отметить: Закончить макет" }).click();
  await page.getByRole("link", { name: "Обзор" }).click();
  await page.getByLabel("Период").selectOption("weekly");
  await expect(page.getByRole("heading", { name: "Результаты недели" })).toBeVisible();
  await expect(page.getByText("Закончить макет", { exact: true })).toBeVisible();
  await expect(page.locator(".section-head").filter({ hasText: "Результаты недели" })).toContainText("1 / 1");
  await expect(page.getByRole("heading", { name: "Продвижение целей" })).toBeVisible();
  await page.getByPlaceholder("Несколько слов для себя").fill("Удалось двигаться постепенно.");
  await page.getByRole("button", { name: "Сохранить обзор" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Обзор сохранён" })).toBeVisible();
  await page.reload();
  await page.getByLabel("Период").selectOption("weekly");
  await expect(page.getByPlaceholder("Несколько слов для себя")).toHaveValue("Удалось двигаться постепенно.");
  await page.getByLabel("Период").selectOption("monthly");
  await expect(page.getByRole("heading", { name: "Продвижение целей" })).toBeVisible();
  await expect(page.getByPlaceholder("Несколько слов для себя")).toHaveValue("");
  await page.getByPlaceholder("Несколько слов для себя").fill("В этом месяце был важен устойчивый ритм.");
  await page.getByRole("button", { name: "Сохранить обзор" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Обзор сохранён" })).toBeVisible();
  await page.reload();
  await page.getByLabel("Период").selectOption("monthly");
  await expect(page.getByPlaceholder("Несколько слов для себя")).toHaveValue("В этом месяце был важен устойчивый ритм.");
});

test("edits and reorders weekly outcomes and keeps the plan after reload", async ({ page }) => {
  await page.goto("/plan?tab=week");
  const input = page.getByRole("textbox", { name: "Новый результат недели" });
  await expect(page.getByRole("button", { name: "Добавить результат" })).toBeEnabled();
  let count = 0;
  const add = async (name: string) => {
    await input.fill(name);
    await page.getByRole("button", { name: "Добавить результат" }).click();
    count += 1;
    await expect(page.locator(".weekly-outcome")).toHaveCount(count);
  };
  await add("Подготовить запуск");
  await add("Согласовать план");
  const rows = page.locator(".weekly-outcome");
  await rows.nth(1).getByRole("button", { name: "Выше: Согласовать план" }).click();
  await expect(rows.nth(0)).toContainText("Согласовать план");
  await rows.nth(0).getByRole("button", { name: "Изменить результат: Согласовать план" }).click();
  const renamed = "Согласовать подробный план подготовки к запуску нового продукта вместе с командой";
  await page.getByRole("textbox", { name: "Название результата недели Согласовать план" }).fill(renamed);
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(rows.nth(0)).toContainText(renamed);
  await page.reload();
  await expect(rows.nth(0)).toContainText(renamed);
  await expect(rows.nth(1)).toContainText("Подготовить запуск");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => rows.nth(0).evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
});

test("weekly review shows recorded habit trends, area balance, and project movement", async ({ page }) => {
  const dates = await page.evaluate(() => {
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const key = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return { today: key(today), tomorrow: key(tomorrow) };
  });
  await page.goto("/plan?tab=areas");
  await page.getByRole("textbox", { name: "Название" }).fill("Здоровье");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByText(/Здоровье/).first()).toBeVisible();

  await page.goto("/plan?tab=projects");
  await page.getByRole("textbox", { name: "Название" }).fill("Беговой план");
  await page.getByLabel("Сфера цели").selectOption({ label: "Здоровье" });
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByText("Беговой план", { exact: true })).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Пробежать пять километров");
  await page.getByLabel("Дата").fill(dates.today);
  await page.getByLabel("Проект").selectOption({ label: "Беговой план" });
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "Выполнить Пробежать пять километров" }).click();

  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Подготовить кроссовки");
  await page.getByLabel("Дата").fill(dates.today);
  await page.getByLabel("Проект").selectOption({ label: "Беговой план" });
  await expect(page.getByLabel("Дата")).toHaveValue(dates.today);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Добавлено на сегодня" })).toBeVisible();
  await expect(page.locator(".task-title-button").filter({ hasText: "Подготовить кроссовки" })).toBeVisible();
  await page.goto("/tasks");
  await page.getByLabel("Список").selectOption("today");
  await expect(page.getByRole("button", { name: /^Подготовить кроссовки/ })).toBeVisible();

  await page.goto("/habits");
  await page.getByRole("textbox", { name: "Новая привычка" }).fill("Пить воду");
  await page.getByLabel("Связать со сферой").selectOption({ label: "Здоровье" });
  await page.getByRole("button", { name: "Добавить привычку" }).click();
  await page.getByRole("button", { name: "Отметить Пить воду" }).click();
  await expect(page.getByRole("button", { name: "Отменить Пить воду" })).toBeVisible();

  await page.goto("/overview");
  await page.getByLabel("Период").selectOption("weekly");
  await expect(page.getByLabel("Динамика успешных отметок привычек").getByRole("listitem", { name: `${dates.today}: 1 успешных из 1 записей` })).toBeVisible();
  await expect(page.getByText("1/2 дел · 1/1 успешных отметок привычек")).toBeVisible();
  await expect(page.getByText("1 выполнено всего · 1 за период · 2 запланировано · Следующее: Подготовить кроссовки")).toBeVisible();
});

test("repeated postponement insight can move a task to Inbox", async ({ page }) => {
  const dates = await page.evaluate(() => {
    const today = new Date();
    const past = new Date(today);
    const tomorrow = new Date(today);
    past.setDate(past.getDate() - 2);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const key = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return { past: key(past), today: key(today), tomorrow: key(tomorrow) };
  });
  await page.goto("/tasks");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Подготовить отчёт без спешки");
  await page.getByLabel("Дата").fill(dates.past);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("button", { name: /^Подготовить отчёт без спешки/ })).toBeVisible();
  for (const date of [dates.today, dates.tomorrow]) {
    await page.getByRole("button", { name: "Действия: Подготовить отчёт без спешки" }).click();
    await page.getByRole("button", { name: "Изменить" }).click();
    await page.getByLabel("Дата").fill(date);
    await page.getByRole("button", { name: "Сохранить" }).click();
  }
  await page.getByRole("link", { name: "Обзор" }).click();
  const insight = page.locator(".settings-card").filter({ hasText: "Подготовить отчёт без спешки" });
  await expect(insight).toContainText("Переносили 2 раза");
  await insight.getByRole("button", { name: "Во входящие" }).click();
  await expect(insight).toHaveCount(0);
});

test("paused and archived habits can be restored from history", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-09-27T12:00:00") });
  await page.goto("/habits");
  await page.getByRole("textbox", { name: "Новая привычка" }).fill("Растяжка");
  await page.getByRole("button", { name: "Добавить привычку" }).click();
  await page.getByRole("button", { name: /История и статистика/ }).click();
  const habit = page.getByRole("heading", { name: "Растяжка" }).locator("..");
  await page.clock.fastForward("24:00:00");
  await habit.getByRole("button", { name: "Поставить на паузу" }).click();
  await expect(habit.getByText(/На паузе/)).toBeVisible();
  const date = page.getByLabel("Дата отметки привычек");
  await date.fill("2026-09-27");
  await expect(page.getByRole("button", { name: "Отметить Растяжка" })).toBeVisible();
  await date.fill("2026-09-28");
  await expect(page.getByText("На сегодня привычек нет")).toBeVisible();
  await page.clock.fastForward("24:00:00");
  await habit.getByRole("button", { name: "Возобновить" }).click();
  await expect(habit.getByText(/На паузе/)).toHaveCount(0);
  await date.fill("2026-09-28");
  await expect(page.getByText("На сегодня привычек нет")).toBeVisible();
  await date.fill("2026-09-29");
  await expect(page.getByRole("button", { name: "Отметить Растяжка" })).toBeVisible();
  await habit.getByRole("button", { name: "В архив" }).click();
  await expect(habit.getByText(/В архиве/)).toBeVisible();
  await habit.getByRole("button", { name: "Вернуть из архива" }).click();
  await expect(habit.getByText(/В архиве/)).toHaveCount(0);
});

test("calendar tab shows a month grid and navigates between months", async ({ page }) => {
  await page.goto("/plan?tab=calendar");
  const grid = page.getByLabel("Календарь месяца");
  await expect(grid).toBeVisible();
  await expect(grid.locator(".calendar-day")).toHaveCount(42);
  const month = page.locator(".section h2").first();
  const before = await month.textContent();
  await page.getByRole("button", { name: "Предыдущий месяц" }).click();
  await expect(month).not.toHaveText(before ?? "");
});

test("visible controls across primary screens have accessible names", async ({ page }) => {
  const routes = ["/", "/inbox", "/tasks", "/habits", "/focus", "/plan?tab=week", "/overview", "/settings"];
  const missing: string[] = [];
  for (const route of routes) {
    await page.goto(route);
    await page.locator(".content").waitFor();
    const unnamed = await page.locator("button:visible, a[href]:visible, input:not([type=hidden]):visible, textarea:visible, select:visible, [role=button]:visible").evaluateAll((elements) => elements.flatMap((element) => {
      const aria = element.getAttribute("aria-label")?.trim();
      const labelledBy = element.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim();
      const labels = "labels" in element ? Array.from((element as HTMLInputElement).labels ?? []).map((label) => label.textContent?.trim() ?? "").join(" ").trim() : "";
      const text = element instanceof HTMLButtonElement || element instanceof HTMLAnchorElement ? element.innerText.trim() : "";
      const title = element.getAttribute("title")?.trim();
      if (aria || labelledBy || labels || text || title) return [];
      return [`${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`];
    }));
    missing.push(...unnamed.map((control) => `${route}: ${control}`));
  }
  expect(missing).toEqual([]);
});

test("links weekly outcomes to goals and projects and keeps the weekly note", async ({ page }) => {
  await page.goto("/plan?tab=areas");
  await page.getByRole("textbox", { name: "Название" }).fill("Работа");
  await page.getByRole("button", { name: "Добавить" }).click();

  await page.goto("/plan?tab=goals");
  await page.getByLabel("Сфера цели").selectOption({ label: "Работа" });
  await page.getByRole("textbox", { name: "Название" }).fill("Запустить практику");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByRole("button", { name: "Редактировать цель Запустить практику" })).toBeVisible();

  await page.goto("/plan?tab=projects");
  await page.getByLabel("Цель проекта").selectOption({ label: "Запустить практику" });
  await page.getByRole("textbox", { name: "Название" }).fill("Новый сайт");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByRole("button", { name: "Редактировать проект Новый сайт" })).toBeVisible();

  await page.goto("/plan?tab=week");
  await page.getByRole("textbox", { name: "Новый результат недели" }).fill("Опубликовать главную страницу");
  await page.getByLabel("Цель результата недели").selectOption({ label: "Запустить практику" });
  await page.getByLabel("Проект результата недели").selectOption({ label: "Новый сайт" });
  await page.getByRole("button", { name: "Добавить результат" }).click();
  const outcome = page.locator(".weekly-outcome").filter({ hasText: "Опубликовать главную страницу" });
  await expect(outcome).toContainText("Запустить практику · Новый сайт");

  await page.getByLabel("Заметка недели").fill("Главное — довести публикацию до конца");
  await page.getByRole("button", { name: "Сохранить заметку" }).click();
  await expect(page.getByRole("button", { name: "Сохранено" })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Заметка недели")).toHaveValue("Главное — довести публикацию до конца");
  await expect(page.locator(".weekly-outcome").filter({ hasText: "Опубликовать главную страницу" })).toContainText("Новый сайт");
});

test("calendar surfaces task deadlines, scheduled habits and project deadlines", async ({ page }) => {
  const today = await page.evaluate(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.getByLabel("Название").fill("Отправить отчёт");
  await page.getByLabel("Дата").fill(today);
  await page.getByLabel("Дедлайн").fill(today);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.locator(".task-title", { hasText: "Отправить отчёт" })).toBeVisible();

  await page.goto("/habits");
  await page.getByLabel("Новая привычка").fill("Прогулка");
  await page.getByRole("button", { name: "Добавить привычку" }).click();
  await expect(page.locator(".task-title", { hasText: "Прогулка" })).toBeVisible();

  await page.goto("/plan?tab=projects");
  await page.getByRole("textbox", { name: "Название" }).fill("Запуск страницы");
  await page.getByRole("button", { name: "Добавить" }).click();
  await page.getByRole("button", { name: "Редактировать проект Запуск страницы" }).click();
  await page.getByLabel("Срок проекта").fill(today);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByLabel("Срок проекта")).not.toBeVisible();

  await page.goto("/plan?tab=calendar");
  const details = page.locator(".calendar-day-details");
  await expect(details.getByText("Дедлайны", { exact: true })).toBeVisible();
  await expect(details.getByText("Отправить отчёт", { exact: true })).toBeVisible();
  await expect(details.getByText("Привычки", { exact: true })).toBeVisible();
  await expect(details.getByText("Прогулка", { exact: true })).toBeVisible();
  await expect(details.getByText("Сроки проектов", { exact: true })).toBeVisible();
  await expect(details.getByText("Запуск страницы", { exact: true })).toBeVisible();
});
