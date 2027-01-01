import { expect, test } from "@playwright/test";
import version from "../public/version.json" with { type: "json" };

test("version stays visible in the header and desktop workspace uses the screen width", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/");
  await expect(page.locator("#headerVersion")).toHaveText(version.versionName);
  await expect(page.locator("#headerVersion")).toBeVisible();
  const desktop = await page.locator("main").boundingBox();
  expect(desktop?.width).toBeGreaterThan(1400);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(page.locator("#headerVersion")).toBeVisible();
    const dimensions = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
  }
});

test.beforeEach(async ({ page }) => {
  await page.route(/(?:firebaseio\.com|firebasedatabase\.app|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|segodnya-reminder-push\..*\.workers\.dev)/i, (route) => route.abort());
});

test("web app keeps the task app behavior rebranded as Сегодня", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Сегодня");
  await expect(page.locator("#todayView h1")).toContainText("Сегодня");

  await expect(page.locator('button.nav-btn[data-view="today"]').first()).toBeVisible();
  await expect(page.locator('button.nav-btn[data-view="all"]').first()).toBeVisible();
  await expect(page.locator("#settingsBtn")).toBeVisible();
  await expect(page.locator("#headerVersion")).toHaveText(version.versionName);
});

test("Google account button is wired and reports an actionable auth failure", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("popup", (popup) => void popup.close());
  await page.goto("/");
  await page.locator("#cloudBtn").click();
  await expect(page.locator("#settingsView")).toHaveClass(/active/);
  const detail = page.locator("#syncDetail");
  await expect(detail).toContainText("Войдите через Google");
  await expect(page.locator("#accountAction")).toBeVisible();
  await page.locator("#accountAction").click();
  await expect.poll(async () => (await detail.innerText()).trim()).not.toBe("Войдите через Google, чтобы синхронизировать устройства");
  await expect(detail).not.toBeEmpty();
  expect(pageErrors).toEqual([]);
});

test("backup settings appear for a signed-out user without enabling unsafe exact restore", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.locator("#settingsBtn").click();
  await page.locator("summary").filter({ hasText: "Копии Google Диска" }).click();
  const panel = page.locator("#driveBackupPanel");
  await expect(panel).toBeVisible();
  await expect(panel.locator("#driveBackupStatus")).toContainText("Войдите через Google");
  await expect(panel.locator("#connectDriveBackup")).toBeVisible();
  await expect(panel.locator("#restoreDriveBackup")).toBeDisabled();
  await expect(panel.locator(".drive-backup-schedule")).toContainText("фоновый запуск не гарантируется");
  expect(errors).toEqual([]);
});

test("new local tasks work and do not import the old Dela browser store", async ({ page }) => {
  const oldStore = JSON.stringify({ tasks: [{ id: "old", title: "Dela-private-sentinel" }] });
  await page.addInitScript((value) => localStorage.setItem("dela_app_v0_1", value), oldStore);
  await page.goto("/");
  await expect(page.getByText("Dela-private-sentinel")).toHaveCount(0);

  const title = `Сегодня acceptance ${Date.now()}`;
  await page.locator(".rail [data-view=\"all\"]").click();
  const quickInput = page.locator("#allQuick");
  await quickInput.fill(title);
  await quickInput.press("Enter");

  const task = page.locator(".task").filter({ hasText: title });
  await expect(task).toBeVisible();
  await task.locator('[data-action="done"]').click();
  await page.locator("#allView [data-filter=done]").click();
  await expect(task).toHaveClass(/done/);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("dela_app_v0_1"))).toBe(oldStore);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("segodnya_app_v0_7"))).toContain(title);
});

test("mobile layout fits 390px without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#todayView h1")).toContainText("Сегодня");
  const dimensions = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
});

test("native safe area insets keep header, tabs and add button clear of system bars", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.locator(".mobile-nav [data-view=\"all\"]").click();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-area-inset-top", "30px");
    document.documentElement.style.setProperty("--safe-area-inset-bottom", "28px");
  });
  const layout = await page.evaluate(() => {
    const rect = (selector: string) => {
      const value = document.querySelector(selector)!.getBoundingClientRect();
      return { top: value.top, bottom: value.bottom, left: value.left, right: value.right };
    };
    return {
      height: window.innerHeight,
      header: rect(".topbar"),
      tabs: rect(".mobile-nav-inner"),
      add: rect("#allView [data-new=all]"),
      safeTop: getComputedStyle(document.documentElement).getPropertyValue("--segodnya-safe-top"),
      safeBottom: getComputedStyle(document.documentElement).getPropertyValue("--segodnya-safe-bottom"),
    };
  });
  expect(layout.safeTop).toContain("30px");
  expect(layout.safeBottom).toContain("28px");
  expect(layout.header.top).toBe(30);
  expect(layout.tabs.bottom).toBeLessThanOrEqual(layout.height - 33);
  expect(layout.add.top).toBeGreaterThan(layout.header.bottom);
  expect(layout.add.bottom).toBeLessThan(layout.tabs.top);
  expect(layout.tabs.left).toBeGreaterThanOrEqual(0);
});

test("mobile Android header keeps its brand and actions visible across themes, safe insets and scroll", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/");
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-area-inset-top", "30px");
    document.documentElement.style.setProperty("--safe-area-inset-bottom", "24px");
  });
  const header = page.locator(".topbar");
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => document.documentElement.dataset.theme = value, theme);
    await expect(page.locator(".brand-title")).toBeVisible();
    await expect(page.locator("#headerVersion")).toBeVisible();
    await expect(page.locator("#cloudBtn")).toBeVisible();
    await expect(page.locator("#themeBtn")).toBeVisible();
    await expect(page.locator("#settingsBtn")).toBeVisible();
    const geometry = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const topbar = rect(".topbar"), title = rect(".brand-title"), content = rect(".layout main");
      return { topbarTop: topbar.top, topbarHeight: topbar.height, titleTop: title.top, titleBottom: title.bottom, contentTop: content.top };
    });
    expect(geometry.topbarTop).toBe(30);
    expect(geometry.topbarHeight).toBe(56);
    expect(geometry.titleTop).toBeGreaterThanOrEqual(30);
    expect(geometry.titleBottom).toBeLessThanOrEqual(geometry.topbarTop + geometry.topbarHeight);
    expect(geometry.contentTop).toBeGreaterThanOrEqual(geometry.topbarTop + geometry.topbarHeight);
    await page.evaluate(() => { const main = document.querySelector("main")!; main.scrollTop = main.scrollHeight; });
    await expect(header).toBeVisible();
    await expect(page.locator(".brand-title")).toBeVisible();
  }
});

test("bottom inset leaves the last task reachable above fixed navigation", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-area-inset-top", "30px");
    document.documentElement.style.setProperty("--safe-area-inset-bottom", "28px");
  });
  for (let index = 0; index < 12; index += 1) {
    await page.locator(".mobile-nav [data-view=\"all\"]").click();
    await page.locator("#allQuick").fill(`Проверка нижнего отступа ${index + 1}`);
    await page.locator("#allQuick").press("Enter");
  }
  await expect(page.locator("#allList .task-title")).toHaveCount(12);
  await page.locator("main").evaluate(main => main.scrollTo({ top: main.scrollHeight, behavior: "instant" }));
  const bounds = await page.evaluate(() => {
    const last = document.querySelectorAll("#allList .task");
    const taskBottom = last[last.length - 1].getBoundingClientRect().bottom;
    const navTop = document.querySelector(".mobile-nav-inner")!.getBoundingClientRect().top;
    return { taskBottom, navTop, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth };
  });
  expect(bounds.taskBottom).toBeLessThanOrEqual(bounds.navTop);
  expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
});

test("mobile scroll stays in the clipped content viewport below the fixed header", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.evaluate(() => document.documentElement.style.setProperty("--safe-area-inset-top", "30px"));
  const main = page.locator("main"), header = page.locator(".topbar");
  const headerBounds = await header.boundingBox();
  expect(headerBounds).not.toBeNull();
  for (let index = 0; index < 18; index += 1) {
    await page.locator('.mobile-nav [data-view="all"]').click();
    await page.locator("#allQuick").fill(`Прокрутка ${index + 1}`);
    await page.locator("#allQuick").press("Enter");
  }
  const initial = await page.evaluate(() => ({ pageY: window.scrollY, mainTop: document.querySelector("main")!.getBoundingClientRect().top, headerBottom: document.querySelector(".topbar")!.getBoundingClientRect().bottom }));
  await main.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const scrolled = await page.evaluate(() => {
    const topbar = document.querySelector(".topbar")!, main = document.querySelector("main")!, lastTitle = document.querySelectorAll("#allList .task-title");
    const title = lastTitle[lastTitle.length - 1].getBoundingClientRect();
    return { pageY: window.scrollY, mainTop: main.getBoundingClientRect().top, headerTop: topbar.getBoundingClientRect().top, headerBottom: topbar.getBoundingClientRect().bottom, mainScrollTop: main.scrollTop, titleTop: title.top, navTop: document.querySelector(".mobile-nav")!.getBoundingClientRect().top };
  });
  expect(initial.pageY).toBe(0);
  expect(scrolled.pageY).toBe(0);
  expect(scrolled.mainScrollTop).toBeGreaterThan(0);
  expect(scrolled.headerTop).toBe(30);
  expect(scrolled.headerBottom).toBeCloseTo(headerBounds!.y + headerBounds!.height, 1);
  expect(scrolled.mainTop).toBeGreaterThanOrEqual(scrolled.headerBottom);
  expect(scrolled.titleTop).toBeGreaterThanOrEqual(scrolled.mainTop);
  expect(scrolled.navTop).toBeGreaterThan(scrolled.mainTop);
});

test("task editor keeps its active field visible when the keyboard shrinks the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await page.locator(".mobile-nav [data-view=\"all\"]").click();
  await page.locator('.mobile-nav [data-view="today"]').click();
  await page.locator('[data-new="today"]').click();
  const title = page.locator("#editTitle");
  await title.focus();
  await page.setViewportSize({ width: 360, height: 470 });
  await expect(page.locator("html")).toHaveClass(/keyboard-open/);
  await expect(page.locator(".mobile-nav")).toBeHidden();
  const bounds = await title.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, height: window.innerHeight };
  });
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.height);
  await page.setViewportSize({ width: 360, height: 800 });
  await title.evaluate((element) => (element as HTMLInputElement).blur());
  await expect(page.locator("html")).not.toHaveClass(/keyboard-open/);
  await expect(page.locator(".mobile-nav")).toBeVisible();
});

test("safe area layout works across views, themes and large text at compact width", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await page.addStyleTag({ content: "html { font-size: 1.3em !important; }" });
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-area-inset-top", "26px");
    document.documentElement.style.setProperty("--safe-area-inset-bottom", "22px");
  });
  for (const view of ["today", "all"]) {
    await page.locator(`.mobile-nav [data-view="${view}"]`).click();
    const visible = await page.locator(`.mobile-nav [data-view="${view}"]`).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight;
    });
    expect(visible).toBe(true);
  }
  await page.locator("#themeBtn").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator("#cloudBtn").click();
  const settingsPage = page.locator("#settingsView");
  await expect(settingsPage).toBeVisible();
  const settingsBounds = await settingsPage.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, scrollHeight: element.scrollHeight, clientWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth };
  });
  expect(settingsBounds.top).toBeGreaterThanOrEqual(0);
  expect(settingsBounds.scrollHeight).toBeGreaterThan(0);
  expect(settingsBounds.scrollWidth).toBeLessThanOrEqual(settingsBounds.clientWidth);
  await page.locator("#settingsBtn").click();
  await expect(page.locator("#settingsView")).not.toHaveClass(/active/);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(320);
});

test('diagnostic export contains event reasons but excludes account and task contents', async ({page})=>{
  await page.goto('/');
  await page.waitForFunction(()=>typeof (window as unknown as {__segodnyaCloudSave?:unknown}).__segodnyaCloudSave==='function');
  await page.locator('.rail [data-view="all"]').click();
  await page.locator('#allQuick').fill('PRIVATE_TASK_SENTINEL');
  await page.locator('#allQuick').press('Enter');
  await page.locator('#settingsBtn').click({ delay: 1400 });
  await page.getByText('Диагностика синхронизации', { exact: true }).click();
  await expect(page.locator('#exportSyncDiagnostics')).toBeVisible();
  const downloaded=page.waitForEvent('download');
  await page.locator('#exportSyncDiagnostics').click();
  const file=await downloaded;
  const {readFile}=await import('node:fs/promises');
  const text=await readFile((await file.path())!,'utf8');
  const report=JSON.parse(text);
  expect(report.appVersion).toBe(version.versionName);
  expect(report.diagnosticBuild).toBe(false);
  expect(report.diagnosticsEnabled).toBe(true);
  expect(text).not.toContain('PRIVATE_TASK_SENTINEL');
  expect(text).not.toMatch(/email|token|uid|taskId/i);
  expect(report.events.some((e:{event:string})=>e.event==='queue:local-save')).toBe(true);
});

test("approved layout fits 320, 360, 390 and 1440 widths with long tasks and both themes", async ({ page }) => {
  await page.goto("/");
  for (const width of [320, 360, 390, 1440]) {
    await page.setViewportSize({ width, height: width < 500 ? 740 : 900 });
    for (const view of ["today", "all"]) {
      const prefix = width <= 720 ? ".mobile-nav" : ".rail";
      await page.locator(prefix + ' [data-view="' + view + '"]').click();
      const dimensions = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
      expect(dimensions.scroll, "horizontal overflow at " + width + "px in " + view).toBeLessThanOrEqual(dimensions.client);
    }
  }
  await page.setViewportSize({ width: 320, height: 740 });
  await page.locator('.mobile-nav [data-view="today"]').click();
  const longTitle = "Длинная задача для проверки переноса текста на самом узком экране " + Date.now();
  await page.locator("#todayQuick").fill(longTitle);
  await page.locator("#todayQuick").press("Enter");
  const activeTask = page.locator("#todayView .task").filter({ hasText: longTitle });
  await expect(activeTask).toBeVisible();
  await activeTask.locator('[data-action="done"]').click();
  await expect(page.locator("#todayDoneBox")).toBeVisible();
  await expect(page.locator("#todayDoneCount")).toHaveText("1");
  await page.locator("#todayDoneBox > summary").click();
  const completed = page.locator("#todayDoneList .task").filter({ hasText: longTitle });
  await completed.locator('[data-action="done"]').click();
  await expect(page.locator("#todayList .task").filter({ hasText: longTitle })).toBeVisible();
  await page.locator("#themeBtn").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator("#themeBtn").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("mobile dark theme has a deep consistent palette and readable task controls", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const lightBackground = await page.locator("html").evaluate((el) => getComputedStyle(el).getPropertyValue("--bg").trim());
  expect(lightBackground).toBe("#f7f8f6");
  await page.locator("#themeBtn").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(200);
  const palette = await page.evaluate(() => {
    const style = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      const css = getComputedStyle(element);
      return { color: css.color, background: css.backgroundColor };
    };
    return {
      bg: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
      body: style("body"),
      heading: style("#todayView h1"),
      title: style("#todayQuick"),
      nav: style(".mobile-nav .nav-btn:not(.active)"),
      activeNav: style(".mobile-nav .nav-btn.active"),
      primary: style("#quickEntryTrigger"),
      plus: style(".quick-add .plus"),
      voice: style(".quick-add .voice"),
    };
  });
  expect(palette.bg).toBe("#0d110e");
  expect(palette.body.background).toBe("rgb(13, 17, 14)");
  expect(palette.heading.color).toBe("rgb(244, 247, 244)");
  expect(palette.title.color).toBe("rgb(244, 247, 244)");
  expect(palette.nav.color).toBe("rgb(186, 198, 188)");
  expect(palette.activeNav.color).toBe("rgb(244, 247, 244)");
  expect(palette.primary.background).toBe("rgb(169, 220, 184)");
  expect(palette.primary.color).toBe("rgb(18, 43, 30)");
  expect(palette.plus.background).toBe("rgb(30, 40, 31)");
  expect(palette.plus.color).toBe("rgb(244, 247, 244)");
  expect(palette.voice.color).toBe("rgb(213, 224, 214)");
  await page.locator("#todayQuick").fill("Проверить читаемость задачи");
  await page.locator("#todayQuick").press("Enter");
  await expect(page.locator("#todayView .task").filter({ hasText: "Проверить читаемость задачи" })).toBeVisible();
  const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(darkOverflow).toBe(true);
  await page.locator("#themeBtn").click();
  await page.waitForTimeout(200);
  const restoredLightBackground = await page.locator("html").evaluate((el) => getComputedStyle(el).getPropertyValue("--bg").trim());
  expect(restoredLightBackground).toBe("#f7f8f6");
  expect(await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(247, 248, 246)");
  await page.locator("#settingsBtn").click();
  expect(await page.locator("#settingsView h1").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(32, 42, 34)");
  expect(await page.locator("#accountAction").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(82, 107, 86)");
});
