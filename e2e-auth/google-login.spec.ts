import { expect, test, type Page } from "@playwright/test";

declare global {
  interface Window {
    __segodnyaAuthTestSignIn?: (email: string) => Promise<void>;
    __segodnya?: { prepareGoogleAccount: () => boolean };
  }
}

async function signInWithEmulatedGoogle(page: Page) {
  page.once("dialog", (dialog) => void dialog.accept());
  await page.evaluate(() => window.__segodnya?.prepareGoogleAccount());
  await expect.poll(() => page.evaluate(() => Boolean(window.__segodnyaAuthTestSignIn))).toBe(true);
  await page.evaluate(async () => {
    if (!window.__segodnyaAuthTestSignIn) throw new Error("Auth Emulator test sign-in is unavailable");
    await window.__segodnyaAuthTestSignIn("auth-emulator@example.com");
  });
  await page.locator("summary").filter({ hasText: "Аккаунт и синхронизация" }).click();
  await expect(page.getByText("auth-emulator@example.com")).toBeVisible();
}

test("Google login syncs local data in both directions between independent web profiles", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Добавить дело" }).first().click();
  await page.locator("#editTitle").fill("Задача до входа в Google");
  const date = await page.evaluate(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  });
  await page.locator("#editDue").fill(date);
  await page.locator("#saveTaskTop").click();
  await expect(page.getByRole("button", { name: "Задача до входа в Google", exact: true })).toBeVisible();

  await page.locator("#settingsBtn").click();
  const beforeAuth = await page.evaluate(() => ({ uid: window.__segodnya?.getActiveUid(), titles: window.__segodnya?.getState().tasks.map((task) => task.title) }));
  expect(beforeAuth.uid).toBeNull(); expect(beforeAuth.titles).toContain("Задача до входа в Google");
  await signInWithEmulatedGoogle(page);
  const afterAuth = await page.evaluate(() => ({ uid: window.__segodnya?.getActiveUid(), titles: window.__segodnya?.getState().tasks.map((task) => task.title) }));
  expect(afterAuth.uid).toBeTruthy(); expect(afterAuth.titles).toContain("Задача до входа в Google");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Задача до входа в Google", exact: true })).toBeVisible();
  await expect(page.locator("#cloudBtn")).toHaveAttribute("aria-label", /Синхронизировано/, { timeout: 15_000 });

  const secondContext = await browser.newContext();
  try {
    const secondPage = await secondContext.newPage();
    await secondPage.goto("/");
    await secondPage.locator("#settingsBtn").click();
    await signInWithEmulatedGoogle(secondPage);
    await secondPage.goto("/");
    await expect(secondPage.getByRole("button", { name: "Задача до входа в Google", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(secondPage.locator("#cloudBtn")).toHaveAttribute("aria-label", /Синхронизировано/, { timeout: 15_000 });
    const task = secondPage.locator(".task").filter({ hasText: "Задача до входа в Google" });
    await task.locator(".check").click();
    await expect.poll(() => page.evaluate(() => window.__segodnya?.getState().tasks.find((item) => item.title === "Задача до входа в Google")?.done)).toBe(true);

    await page.locator("#todayDoneBox > summary").click();
    await expect(page.locator("#todayDoneList .task")).toContainText("Задача до входа в Google", { timeout: 15_000 });
    await expect(page.locator("#todayDoneList .task")).toHaveClass(/done/);
    await expect.poll(() => secondPage.evaluate(() => window.__segodnya?.getState().tasks.find((item) => item.title === "Задача до входа в Google")?.done)).toBe(true);
    await expect(secondPage.locator("#cloudBtn")).toHaveAttribute("aria-label", /Синхронизировано/, { timeout: 15_000 });
  } finally {
    await secondContext.close();
  }
});
