import { expect, test, type Page } from "@playwright/test";

async function openCalendar(page: Page) {
  await page.getByRole("button", { name: "Разделы", exact: true }).tap();
  await page.locator("#sectionChoices").getByRole("button", { name: "Календарь", exact: true }).tap();
}

for (const width of [320, 360, 390, 412]) {
  test.describe(`mobile calendar at ${width} CSS px`, () => {
    test.use({ viewport: { width, height: width === 320 ? 700 : 820 }, isMobile: true, hasTouch: true, timezoneId: "Asia/Novosibirsk" });

    test("keeps one date across views with reachable actions and a readable agenda", async ({ page }) => {
      await page.goto("/");
      await openCalendar(page);
      const dock = page.locator("#calendarMobileDock");
      const modes = page.locator("#calendarMobileModes");
      await expect(dock).toBeVisible();
      const position = await dock.boundingBox();
      const navigation = await page.locator(".mobile-nav").boundingBox();
      expect(position!.y).toBeGreaterThan(480);
      expect(position!.y + position!.height).toBeLessThanOrEqual(navigation!.y + 1);
      const date = dock.getByLabel("Выбрать дату");
      await date.fill("2028-02-28");
      await modes.getByRole("button", { name: "Неделя", exact: true }).tap();
      await expect(page.locator('#calendarCanvas button[data-date="2028-02-28"]')).toHaveAttribute("aria-pressed", "true");
      await dock.getByRole("button", { name: "Новое событие" }).tap();
      await expect(page.locator("#eventStartDate")).toHaveValue("2028-02-28");
      const name = "Обсудить сроки установки дверей, комплектацию и порядок доставки материалов на объект";
      await page.locator("#eventTitle").fill(name);
      await page.getByRole("button", { name: "Сохранить", exact: true }).tap();
      const title = page.locator("#calendarAgenda .calendar-event-name");
      await expect(title).toHaveText(name);
      expect(await title.evaluate(el => Number.parseInt(getComputedStyle(el).fontSize, 10))).toBeGreaterThanOrEqual(16);
      await expect(page.locator("#calendarCanvas .calendar-event-preview").first()).toBeHidden();
      await modes.getByRole("button", { name: "Месяц", exact: true }).tap();
      await expect(page.locator('.calendar-month-day[data-date="2028-02-28"]')).toHaveAttribute("aria-pressed", "true");
      await modes.getByRole("button", { name: "День", exact: true }).tap();
      await expect(title).toHaveText(name);
      expect(await page.evaluate(() => document.querySelector("main")!.scrollWidth <= document.querySelector("main")!.clientWidth)).toBe(true);
      await dock.getByRole("button", { name: "Сегодня", exact: true }).tap();
      await expect(date).not.toHaveValue("2028-02-28");
    });
  });
}

test.describe("mobile accessible reminder editor", () => {
  test.use({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true, timezoneId: "Asia/Novosibirsk" });
  test("keeps standard reminders visible, editable and persistent alongside a second offset", async ({ page }) => {
    await page.goto("/");
    await openCalendar(page);
    const dock = page.locator("#calendarMobileDock");
    const date = dock.getByLabel("Выбрать дату");
    await date.fill("2031-12-31");
    await dock.getByRole("button", { name: "Новое событие" }).tap();
    await page.locator("#eventTitle").fill("Встреча перед новым годом");
    await page.locator("#eventAllDay").uncheck();
    await page.locator("#eventStartTime").fill("13:00");
    await page.locator("#eventEndTime").fill("14:00");
    await expect(page.getByRole("combobox", { name: "Напоминание", exact: true })).toBeVisible();
    await expect(page.locator("#eventLocation")).toBeHidden();
    await page.getByRole("combobox", { name: "Напоминание", exact: true }).selectOption("15");
    await page.locator("#calendarAdvanced summary").tap();
    await page.locator('#eventReminderChoices input[value="60"]').check();
    await page.getByRole("button", { name: "Сохранить", exact: true }).tap();
    await page.reload();
    await openCalendar(page);
    await date.fill("2031-12-31");
    await page.locator("#calendarAgenda .calendar-event").tap();
    await expect(page.getByRole("combobox", { name: "Напоминание", exact: true })).toHaveValue("multiple");
    await expect(page.locator('#eventReminderChoices input[value="15"]')).toBeChecked();
    await expect(page.locator('#eventReminderChoices input[value="60"]')).toBeChecked();
    await page.locator("#eventStartDate").fill("2032-01-01");
    await page.locator("#eventStartDate").dispatchEvent("change");
    await page.getByRole("button", { name: "Сохранить", exact: true }).tap();
    await expect(date).toHaveValue("2032-01-01");
    await page.locator("#calendarAgenda .calendar-event").tap();
    await expect(page.locator("#eventStartTime")).toHaveValue("13:00");
    await expect(page.locator("#eventEndTime")).toHaveValue("14:00");
    await expect(page.getByRole("combobox", { name: "Напоминание", exact: true })).toHaveValue("multiple");
    await page.getByRole("combobox", { name: "Напоминание", exact: true }).selectOption("none");
    await page.getByRole("button", { name: "Сохранить", exact: true }).tap();
    await page.locator("#calendarAgenda .calendar-event").tap();
    await expect(page.locator("#eventReminderChoices input:checked")).toHaveCount(0);
  });
});

test.describe("calendar dock stays attached to bottom navigation", () => {
  test.use({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
  test("restores one reachable row after the editor keyboard and system inset change", async ({ page }) => {
    await page.goto("/");
    await openCalendar(page);
    const dock = page.locator("#calendarMobileDock");
    const nav = page.locator(".mobile-nav");
    const modes = page.locator("#calendarMobileModes");
    await expect(dock.locator(".calendar-modes")).toHaveCount(0);
    await expect(modes.getByRole("button", { name: "Неделя", exact: true })).toBeVisible();

    await dock.getByRole("button", { name: "Новое событие" }).tap();
    await page.locator("#eventTitle").focus();
    await page.setViewportSize({ width: 320, height: 435 });
    await page.evaluate(() => document.documentElement.classList.add("keyboard-open"));
    await expect(dock).toBeHidden();
    await page.locator("#calendarClose").tap();
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--safe-area-inset-bottom", "36px");
      document.documentElement.classList.remove("keyboard-open");
    });
    await page.setViewportSize({ width: 320, height: 700 });
    const db = (await dock.boundingBox())!;
    const nb = (await nav.boundingBox())!;
    expect(db.height).toBeLessThanOrEqual(56);
    expect(Math.abs(db.y + db.height - nb.y)).toBeLessThanOrEqual(2);
    const controls = [dock.getByRole("button", { name: "Сегодня" }), dock.getByLabel("Выбрать дату"), dock.getByRole("button", { name: "Новое событие" })];
    for (const control of controls) {
      const rect = (await control.boundingBox())!;
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.y + rect.height).toBeLessThanOrEqual(nb.y + 1);
      expect(await control.evaluate(e => {
        const b = e.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return e === hit || e.contains(hit);
      })).toBe(true);
    }
    await controls[1]!.focus();
    await expect(controls[1]!).toBeFocused();
    await controls[1]!.fill("2031-01-01");
    await controls[2]!.tap();
    await expect(page.locator("#eventStartDate")).toHaveValue("2031-01-01");
  });
});
