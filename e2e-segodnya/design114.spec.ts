import { expect, test } from "@playwright/test";

for (const width of [320, 360, 390, 412]) {
  test.describe(`visual navigation at ${width}px`, () => {
    test.use({ viewport: { width, height: 820 }, isMobile: true, hasTouch: true, locale: "ru-RU" });
    test("mobile tasks have one menu row and legible unbroken due dates", async ({ page, baseURL }) => {
      await page.route("**/*", route => new URL(route.request().url()).origin === new URL(baseURL!).origin ? route.continue() : route.abort());
      await page.clock.setFixedTime(new Date(2031, 0, 23, 12, 0));
      await page.goto("/");
      await page.addStyleTag({ content: "html { font-size: 18.4px !important }" });
      const title = "Забрать документы из мастерской";
      await page.locator("#todayQuick").fill(title);
      await page.locator("#todayQuick").press("Enter");
      let row = page.locator("#todayView .task").filter({ hasText: title });
      await row.locator(".task-more > summary").tap();
      await row.getByRole("button", { name: "Редактировать", exact: true }).tap();
      await page.locator("#editDue").fill("2031-01-22");
      await page.locator("#editDue").dispatchEvent("change");
      await page.locator("#saveTaskTop").tap();
      for (const [view, label] of [["today", "Сегодня"], ["all", "Все дела"]] as const) {
        await page.locator(".mobile-nav").getByRole("button", { name: label, exact: true }).tap();
        if (view === "all") {
          await page.locator("#toggleTaskSearch").tap();
          await page.locator("#search").fill(title);
          await page.locator("#search").blur();
        }
        row = page.locator(`#${view}View .task`).filter({ hasText: title });
        await expect(row).toBeVisible();
        const dates = row.locator(".badge.overdue");
        await expect(dates).toContainText("22.01");
        const menu = row.locator(".task-more > summary");
        const m = (await menu.boundingBox())!;
        const d = (await dates.boundingBox())!;
        const titleBox = (await row.locator(".task-title").boundingBox())!;
        expect(Math.min(m.width, m.height)).toBeGreaterThanOrEqual(44);
        expect(d.x + d.width).toBeLessThanOrEqual(m.x + 1);
        expect(d.y).toBeGreaterThan(titleBox.y);
        expect(d.height).toBeLessThan(23);
        expect(m.y).toBeLessThan(d.y);
        await expect(row.locator(".task-subtasks > summary")).toBeHidden();
        if (view === "today") {
          await page.locator("#todayQuick").fill("Позвонить");
          await page.locator("#todayQuick").press("Enter");
          const plain = page.locator("#todayView .task").filter({ hasText: "Позвонить" });
          await expect(plain).toBeVisible();
          expect((await plain.boundingBox())!.height).toBeLessThanOrEqual(58);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
      await row.locator(".task-more > summary").tap();
      await expect(row.getByRole("button", { name: "Редактировать", exact: true })).toBeVisible();
      await row.getByRole("button", { name: "Добавить подзадачу", exact: true }).tap();
      await expect(row.locator(".task-subtask-panel")).toBeVisible();
    });
    test("one tap to Calendar; habits accessible from Today; no sideways page scroll in either theme", async ({ page, baseURL }) => {
      await page.route("**/*", route => new URL(route.request().url()).origin === new URL(baseURL!).origin ? route.continue() : route.abort());
      await page.clock.setFixedTime(new Date(2031, 0, 23, 12, 0));
      await page.goto("/");
      const mobileNav = page.locator(".mobile-nav");
      const calendar = mobileNav.getByRole("button", { name: "Календарь", exact: true });
      await expect(calendar).toBeVisible();
      await calendar.tap();
      await expect(page.locator("#calendarView")).toBeVisible();
      await expect(calendar).toHaveAttribute("aria-current", "page");
      const dock = page.locator("#calendarMobileDock");
      const weekMode = page.locator("#calendarMobileModes").getByRole("button", { name: "Неделя", exact: true });
      await weekMode.tap();
      await expect(weekMode).toHaveAttribute("aria-pressed", "true");
      await mobileNav.getByRole("button", { name: "Разделы", exact: true }).tap();
      await page.locator("#sectionChoices").getByRole("button", { name: "Привычки", exact: true }).tap();
      await page.getByRole("button", { name: "Создать привычку" }).first().tap();
      await page.locator(".habit-dialog[open]").getByLabel("Название", { exact: true }).fill("Тест: утренняя разминка");
      await page.getByRole("button", { name: "Сохранить привычку", exact: true }).tap();
      await mobileNav.getByRole("button", { name: "Сегодня", exact: true }).tap();
      const openHabits = page.locator("#todayView .habit-today").getByRole("button", { name: "Открыть привычки", exact: true });
      await expect(openHabits).toBeVisible();
      await openHabits.tap();
      await expect(page.locator("#habitsView").getByText("Тест: утренняя разминка", { exact: true })).toBeVisible();
      for (const theme of ["light", "dark"]) {
        if (theme === "dark") await page.locator("#themeBtn").tap();
        await calendar.tap();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        const add = dock.getByRole("button", { name: "Новое событие" });
        expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

test("leaves an explicitly pinned navigation arrangement alone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.addInitScript(() => localStorage.setItem("segodnya_ui_navigation:mobile", JSON.stringify(["today", "habits", "focus", "notes"])));
  await page.goto("/");
  const nav = page.locator(".mobile-nav");
  await expect(nav.getByRole("button", { name: "Привычки", exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Фокус", exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Календарь", exact: true })).toHaveCount(0);
});

test("Today shows the nearest event and opens its date without editing the record", async ({ page, baseURL }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === new URL(baseURL!).origin ? route.continue() : route.abort());
  await page.clock.setFixedTime(new Date(2031, 0, 23, 12, 0));
  await page.goto("/");
  await page.locator("#quickEntryTrigger").click();
  await page.getByRole("dialog", { name: "Добавить запись" }).getByRole("button", { name: "Событие", exact: true }).click();
  await page.locator("#eventStartDate").fill("2031-01-24");
  await page.locator("#eventStartDate").dispatchEvent("change");
  await page.locator("#eventTitle").fill("Синтетическая встреча завтрашнего дня");
  await page.locator("#calendarEventForm").getByRole("button", { name: "Сохранить", exact: true }).click();
  await page.locator('.rail [data-view="today"]').click();
  const card = page.getByRole("region", { name: "Ближайшее событие", exact: true });
  await expect(card).toContainText("Синтетическая встреча завтрашнего дня");
  await card.getByRole("button", { name: "Открыть календарь", exact: true }).click();
  await expect(page.locator("#calendarDatePicker")).toHaveValue("2031-01-24");
  await expect(page.locator("#calendarEventDialog")).toBeHidden();
});
