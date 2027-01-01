import { expect, test } from "@playwright/test";

test("habit marks are shared by Day, Week and Today and remain after reopening offline", async ({ page, context }) => {
  await page.goto("/");
  await page.locator('.rail [data-view="habits"]').click();
  await page.getByRole("button", { name: "Создать привычку" }).click();
  await page.locator(".habit-dialog[open]").getByLabel("Название", { exact: true }).fill("Чтение");
  await page.getByRole("button", { name: "Сохранить привычку" }).click();
  await page.getByRole("button", { name: "Нет отметки · Чтение", exact: true }).click();
  await expect(page.locator("#habitsView .habit-progress")).toHaveText("Выполнено 1 из 1 · 100%");
  await page.getByRole("button", { name: "Неделя", exact: true }).click();
  await expect(page.locator(".habit-week-table [data-status=done]")).toHaveCount(1);
  await page.getByRole("button", { name: "Статистика", exact: true }).click();
  await expect(page.locator("#habitsView .habit-stat")).toContainText("Выполнено 1");
  await page.locator('.rail [data-view="today"]').click();
  await page.locator("#todayView .habit-today summary").click();
  await expect(page.locator("#todayView .habit-today-count")).toHaveText("1/1");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Выполнено · Чтение", exact: true }).click();
  await expect(page.locator("#todayView .habit-today-count")).toHaveText("0/1");
  await page.locator('.rail [data-view="habits"]').click();
  await page.getByRole("button", { name: "День", exact: true }).click();
  await expect(page.getByRole("button", { name: "Нет отметки · Чтение", exact: true })).toBeVisible();
  await context.setOffline(false);
  await page.reload();
  await page.locator('.rail [data-view="habits"]').click();
  await expect(page.getByRole("button", { name: "Нет отметки · Чтение", exact: true })).toBeVisible();
});

test("a quantitative habit keeps actual values above its goal and retains history when archived", async ({ page }) => {
  await page.goto("/");
  await page.locator('.rail [data-view="habits"]').click();
  await page.getByRole("button", { name: "Создать привычку" }).click();
  const editor = page.locator(".habit-dialog[open]");
  await editor.getByLabel("Название", { exact: true }).fill("Страницы");
  await editor.getByLabel("Тип отслеживания").selectOption("count");
  await editor.getByLabel("Цель или верхний предел").fill("2");
  await editor.getByLabel("Единица измерения").fill("страниц");
  await editor.getByRole("button", { name: "Сохранить привычку" }).click();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Прибавить 1 · Страницы", exact: true }).click();
  await expect(page.locator(".habit-row .habit-mark")).toHaveText("3/2");
  await page.locator(".habit-row summary").click();
  await page.getByRole("button", { name: "Архивировать", exact: true }).click();
  await expect(page.getByRole("button", { name: "Прибавить 1 · Страницы", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Статистика", exact: true }).click();
  await page.getByRole("button", { name: "Статистика Страницы", exact: true }).click();
  await page.getByText("Список отметок", { exact: true }).click();
  await expect(page.locator(".habit-stat li")).toContainText("3");
});

test("habit editor protects unsaved changes and a full week fits at 390px", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 2, 12));
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "Разделы", exact: true }).click();
  await page.locator("#sectionChoices").getByRole("button", { name: "Привычки", exact: true }).click();
  await page.getByRole("button", { name: "Создать привычку" }).click();
  const editor = page.locator(".habit-dialog[open]");
  await expect(editor.getByText("Не задано", { exact: true })).toBeVisible();
  await editor.getByLabel("Название", { exact: true }).fill("Утренняя зарядка и подготовка к прогулке");
  page.once("dialog", dialog => void dialog.dismiss());
  await editor.getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "Сохранить привычку" }).click();
  const checkbox = page.locator(".habit-row .habit-check");
  expect((await checkbox.boundingBox())?.width).toBeGreaterThanOrEqual(44);
  expect((await checkbox.locator("span").boundingBox())?.width).toBe(20);
  await checkbox.click();
  await expect(page.getByRole("progressbar", { name: "Дневной прогресс привычек" })).toHaveJSProperty("value", 1);
  await page.getByRole("button", { name: "Неделя", exact: true }).click();
  await expect(page.locator(".habit-week-table th[scope=col]")).toHaveCount(7);
  expect((await page.locator(".habit-week-table th[scope=row]").boundingBox())?.width).toBeGreaterThanOrEqual(95);
  expect(await page.locator(".habit-week-scroll").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.locator(".habit-week-table [data-status=future]").first()).toBeDisabled();
});

test("habit restart preserves same-day history and requires confirmation to clear it", async ({ page }) => {
  await page.goto("/");
  await page.locator('.rail [data-view="habits"]').click();
  await page.getByRole("button", { name: "Создать привычку" }).click();
  await page.locator(".habit-dialog[open]").getByLabel("Название", { exact: true }).fill("Тест периода");
  await page.getByRole("button", { name: "Сохранить привычку" }).click();
  const unchecked = page.getByRole("button", { name: "Нет отметки · Тест периода", exact: true });
  await unchecked.click();

  const restart = page.locator(".habit-restart-dialog[open]");
  const open = async () => {
    await page.locator(".habit-row summary").click();
    await page.locator(".habit-row").getByRole("button", { name: "Начать заново", exact: true }).click();
  };
  await open();
  await expect(restart.getByRole("radio", { name: "Начать новый период" })).toBeChecked();
  await expect(restart).toContainText("Сегодняшние отметки");
  await restart.getByRole("button", { name: "Начать заново" }).click();
  await expect(unchecked).toBeVisible();
  await page.getByRole("button", { name: "Статистика", exact: true }).click();
  await expect(page.locator(".habit-stat")).toContainText("Нет данных");
  await page.getByRole("button", { name: "Вся история", exact: true }).click();
  await expect(page.locator(".habit-stat summary").filter({ hasText: "Отметки: 1" })).toBeVisible();

  await page.getByRole("button", { name: "День", exact: true }).click();
  await open();
  await restart.getByRole("radio", { name: "Полностью сбросить историю" }).check();
  page.once("dialog", dialog => void dialog.dismiss());
  await restart.getByRole("button", { name: "Начать заново" }).click();
  await expect(restart).toBeVisible();
  page.once("dialog", dialog => void dialog.accept());
  await restart.getByRole("button", { name: "Начать заново" }).click();
  await expect(restart).toBeHidden();
  await page.reload();
  await page.locator('.rail [data-view="habits"]').click();
  await expect(unchecked).toBeVisible();
  await page.getByRole("button", { name: "Статистика", exact: true }).click();
  await page.getByRole("button", { name: "Вся история", exact: true }).click();
  await expect(page.locator(".habit-stat summary").filter({ hasText: "Отметки: 1" })).toHaveCount(0);
});

test("one confirmation clears all habit history, including paused and archived habits", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 2, 12));
  await page.goto("/");
  await page.locator('.rail [data-view="habits"]').click();
  for (const [name, state] of [["Активная", ""], ["На паузе", "Пауза"], ["Архивная", "Архивировать"]]) {
    await page.getByRole("button", { name: "Создать привычку" }).click();
    const editor = page.locator(".habit-dialog[open]");
    await editor.getByLabel("Название", { exact: true }).fill(name);
    await editor.getByRole("button", { name: "Сохранить привычку" }).click();
    const row = page.locator(".habit-row").filter({ hasText: name });
    await row.getByRole("button", { name: "Нет отметки · " + name, exact: true }).click();
    if (state) {
      await row.locator("summary").click();
      await row.getByRole("button", { name: state, exact: true }).click();
    }
  }
  const button = page.getByRole("button", { name: "Начать всё заново", exact: true });
  const dialog = page.getByRole("dialog", { name: "Начать всё заново?" });
  const active = page.locator(".habit-row").filter({ hasText: "Активная" });
  await button.click();
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(active).toHaveAttribute("data-status", "done");
  await button.click();
  await expect(dialog.locator("input")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Начать заново", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(active).toHaveAttribute("data-status", "unmarked");
  await page.getByRole("button", { name: "Неделя", exact: true }).click();
  await expect(page.locator(".habit-week-table [data-status=done]")).toHaveCount(0);
  await page.getByRole("button", { name: "Статистика", exact: true }).click();
  await expect(page.locator(".habit-stat")).toHaveCount(3);
  await expect(page.locator(".habit-stat").getByText("Нет данных", { exact: true })).toHaveCount(3);
  await page.getByRole("button", { name: "Вся история", exact: true }).click();
  await expect(page.locator(".habit-stat summary").filter({ hasText: "Отметки: 1" })).toHaveCount(0);
  await page.reload();
  await page.locator('.rail [data-view="habits"]').click();
  await expect(active).toHaveAttribute("data-status", "unmarked");
  await active.getByRole("button", { name: "Нет отметки · Активная", exact: true }).click();
  await expect(active).toHaveAttribute("data-status", "done");
  await button.click();
  await dialog.getByRole("button", { name: "Начать заново", exact: true }).click();
  await expect(active).toHaveAttribute("data-status", "unmarked");
});
