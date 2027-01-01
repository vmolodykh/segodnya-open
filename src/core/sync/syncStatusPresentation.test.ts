import { describe, expect, it } from "vitest";
import { syncStatusPresentation } from "./syncStatusPresentation";

describe("sync status presentation", () => {
  it("keeps the confirmed state compact but fully named for assistive technology", () => {
    const status = syncStatusPresentation("online", "Синхронизировано");
    expect(status.visibleLabel).toBe("");
    expect(status.kind).toBe("online");
    expect(status.accessibleLabel).toContain("Синхронизировано");
  });

  it.each([
    ["syncing", "Синхронизация…", "Синхронизация", "syncing"],
    ["syncing", "Офлайн", "Офлайн", "offline"],
    ["syncing", "Есть неотправленные изменения", "Ожидают отправки", "pending"],
    ["error", "Ошибка синхронизации", "Ошибка", "error"],
  ])("presents %s / %s without claiming success", (kind, detail, label, normalized) => {
    const status = syncStatusPresentation(kind, detail);
    expect(status.visibleLabel).toBe(label);
    expect(status.kind).toBe(normalized);
    expect(status.accessibleLabel).not.toMatch(/^Синхронизировано\./);
  });
});
