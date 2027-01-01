import { afterEach, describe, expect, it, vi } from "vitest";
import { database } from "./database";
import { localDataService } from "./localDataService";
import { createTask } from "../../features/tasks/domain/task";

afterEach(async () => {
  localStorage.removeItem("segodnya.app-lock.v1");
  await Promise.all([
    database.tasks.clear(), database.steps.clear(), database.settings.clear(),
    database.habits.clear(), database.habitEntries.clear(), database.focusSessions.clear(),
    database.projects.clear(), database.goals.clear(), database.areas.clear(),
    database.dailyPlans.clear(), database.weeklyPlans.clear(), database.weeklyOutcomes.clear(),
    database.reviews.clear(), database.reminders.clear(), database.syncOperations.clear(),
  ]);
});

describe("local backup and restore", () => {
  it("exports settings and restores a full snapshot atomically", async () => {
    const task = createTask({ title: "Из копии", note: "", scheduledDate: null, deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null }, new Date("2026-09-28T12:00:00.000Z"), "from-backup");
    await database.tasks.put({ ...task, userId: "previous-account" });
    await database.settings.put({ id: "main", theme: "dark", textSize: "large" });
    const backup = await localDataService.exportBackup();
    await database.tasks.clear();
    await database.tasks.put({ id: "old", title: "Текущая" } as never);
    await database.syncOperations.put({ id: "stale", entityType: "task", entityId: "old", operation: "UPDATE", payloadVersion: 1, queuedAt: new Date().toISOString(), retryCount: 0, lastError: null });

    await expect(localDataService.restoreBackup(backup)).resolves.toEqual({ records: 1 });
    expect(await database.tasks.get("from-backup")).toMatchObject({ id: "from-backup", title: "Из копии", userId: null, deviceId: null });
    expect(await database.settings.get("main")).toMatchObject({ theme: "dark", textSize: "large" });
    expect(await database.syncOperations.count()).toBe(0);
  });


  it("exports a portable snapshot without account or device ownership and previews it before restore", async () => {
    const task = createTask({ title: "Переносимое дело", note: "", scheduledDate: null, deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null }, new Date("2026-10-03T00:00:00.000Z"), "portable-task");
    await database.tasks.put({ ...task, userId: "uid-secret", deviceId: "device-secret" });
    const backup = await localDataService.exportBackup();
    const exported = JSON.parse(backup) as { tasks: Array<{ userId: string | null; deviceId: string | null }> };
    expect(exported.tasks[0]).toMatchObject({ userId: null, deviceId: null });
    expect(backup).not.toContain("uid-secret");
    expect(backup).not.toContain("device-secret");
    expect(localDataService.inspectBackup(backup)).toMatchObject({ schemaVersion: 5, records: 1, settingsIncluded: true, legacyBaseline: false, counts: { tasks: 1 } });
  });

  it("previews a baseline v2 backup without writing it", async () => {
    const legacyDate = "2026-09-28T12:00:00.000Z";
    const oldBackup = JSON.stringify({
      schemaVersion: 2, exportedAt: legacyDate,
      tasks: [{ id: "old-task-preview", title: "Старое дело", note: "", status: "active", scheduledDate: null, deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null, order: 0, createdAt: legacyDate, updatedAt: legacyDate, completedAt: null, deletedAt: null, version: 1 }],
      steps: [],
    });
    expect(localDataService.inspectBackup(oldBackup)).toMatchObject({ schemaVersion: 2, records: 1, settingsIncluded: false, legacyBaseline: true, counts: { tasks: 1, habits: 0 } });
    expect(await database.tasks.count()).toBe(0);
  });

  it("never includes the per-device app lock verifier in a user backup", async () => {
    localStorage.setItem("segodnya.app-lock.v1", JSON.stringify({
      method: "password",
      salt: "device-only-salt",
      verifier: "device-only-verifier",
    }));

    const backup = await localDataService.exportBackup();

    expect(backup).not.toContain("segodnya.app-lock.v1");
    expect(backup).not.toContain("device-only-salt");
    expect(backup).not.toContain("device-only-verifier");
  });

  it("restores the original Сегодня v2 export and upgrades its task records", async () => {
    const legacyDate = "2026-09-28T12:00:00.000Z";
    await database.settings.put({ id: "main", theme: "dark", textSize: "large" });
    await database.habits.put({ id: "newer-only", title: "Удалить из старого снимка", description: "", type: "boolean", targetValue: 1, unit: "", schedule: { mode: "daily" }, scheduleHistory: [], goalId: null, areaId: null, status: "active", pausedUntil: null, reminderId: null, timeOfDay: null, order: 0, userId: null, deviceId: null, createdAt: legacyDate, updatedAt: legacyDate, deletedAt: null, version: 1 });
    const oldBackup = {
      schemaVersion: 2,
      exportedAt: legacyDate,
      tasks: [{ id: "old-task", title: "Дело из версии 0.1.0", note: "Старый архив", status: "active", scheduledDate: null, deadline: null, priority: "medium", isDailyHighlight: true, estimatedMinutes: null, order: 0, createdAt: legacyDate, updatedAt: legacyDate, completedAt: null, deletedAt: null, version: 1 }],
      steps: [{ id: "old-step", taskId: "old-task", title: "Старый шаг", completed: false, order: 0, createdAt: legacyDate, updatedAt: legacyDate }],
    };

    await expect(localDataService.restoreBackup(JSON.stringify(oldBackup))).resolves.toEqual({ records: 2 });
    expect(await database.tasks.get("old-task")).toMatchObject({ title: "Дело из версии 0.1.0", status: "active", recurrenceRule: null, rescheduleCount: 0, userId: null });
    expect(await database.steps.get("old-step")).toMatchObject({ title: "Старый шаг", userId: null, version: 1 });
    expect(await database.habits.count()).toBe(0);
    expect(await database.settings.get("main")).toMatchObject({ theme: "dark", textSize: "large" });
  });

  it("rejects invalid or incomplete input without changing local data", async () => {
    await database.tasks.put({ id: "keep", title: "Оставить" } as never);
    await expect(localDataService.restoreBackup("не json")).rejects.toThrow("корректным JSON");
    await expect(localDataService.restoreBackup(JSON.stringify({ app: "segodnya", schemaVersion: 3, backupVersion: 1, tasks: [] }))).rejects.toThrow("отсутствует");
    const corrupted = { app: "segodnya", schemaVersion: 3, tasks: [{ id: "bad", title: "Без обязательных полей" }], steps: [], habits: [], habitEntries: [], focusSessions: [], projects: [], goals: [], areas: [], dailyPlans: [], weeklyPlans: [], weeklyOutcomes: [], reviews: [], reminders: [] };
    await expect(localDataService.restoreBackup(JSON.stringify(corrupted))).rejects.toThrow("повреждённые данные");
    const malformedSettings = JSON.parse(await localDataService.exportBackup()) as Record<string, unknown>;
    malformedSettings.tasks = [];
    malformedSettings.settings = [{ id: "main", theme: "system", textSize: "normal", notifications: { tasks: "да" } }];
    await expect(localDataService.restoreBackup(JSON.stringify(malformedSettings))).rejects.toThrow("настроек повреждён");
    expect(await database.tasks.get("keep")).toEqual({ id: "keep", title: "Оставить" });
  });

  it("rolls back every collection when a write fails during restore", async () => {
    const snapshotTask = createTask({ title: "Из снимка", note: "", scheduledDate: null, deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null }, new Date("2026-09-28T12:00:00.000Z"), "snapshot-task");
    await database.tasks.put(snapshotTask);
    await database.areas.put({ id: "snapshot-area", title: "Из снимка", icon: "◯", order: 1, archived: false, userId: null, deviceId: null, createdAt: snapshotTask.createdAt, updatedAt: snapshotTask.updatedAt, deletedAt: null, version: 1 });
    const backup = await localDataService.exportBackup();

    const currentTask = createTask({ title: "Оставить на месте", note: "", scheduledDate: null, deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null }, new Date("2026-09-29T12:00:00.000Z"), "current-task");
    await database.tasks.clear();
    await database.tasks.put(currentTask);
    await database.areas.clear();
    await database.areas.put({ id: "current-area", title: "Сохранить сферу", icon: "◯", order: 1, archived: false, userId: null, deviceId: null, createdAt: currentTask.createdAt, updatedAt: currentTask.updatedAt, deletedAt: null, version: 1 });
    vi.spyOn(database.table("areas"), "bulkPut").mockRejectedValueOnce(new Error("simulated restore failure"));

    await expect(localDataService.restoreBackup(backup)).rejects.toThrow("simulated restore failure");
    expect(await database.tasks.toArray()).toEqual([currentTask]);
    expect(await database.areas.toArray()).toEqual([expect.objectContaining({ id: "current-area", title: "Сохранить сферу" })]);
  });
});
