import { afterEach, describe, expect, it } from "vitest";
import { database } from "./database";
import { localDataService } from "./localDataService";
import { createTask } from "../../features/tasks/domain/task";

afterEach(async () => {
  await Promise.all([
    database.tasks.clear(), database.steps.clear(), database.settings.clear(),
    database.habits.clear(), database.habitEntries.clear(), database.focusSessions.clear(),
    database.projects.clear(), database.goals.clear(), database.areas.clear(),
    database.dailyPlans.clear(), database.weeklyPlans.clear(), database.weeklyOutcomes.clear(),
    database.reviews.clear(), database.reminders.clear(), database.syncOperations.clear(),
  ]);
});

describe("large local backup", () => {
  it("exports and validates ten thousand tasks as a portable snapshot", async () => {
    const now = new Date("2026-10-03T00:00:00.000Z");
    const tasks = Array.from({ length: 10_000 }, (_, index) => ({
      ...createTask({
        title: `Дело ${index + 1}`,
        note: index % 10 === 0 ? "Проверка большой резервной копии" : "",
        scheduledDate: null,
        deadline: null,
        priority: "none" as const,
        isDailyHighlight: false,
        estimatedMinutes: null,
      }, now, `backup-stress-${index}`),
      userId: "stress-account",
      deviceId: "stress-device",
      order: index,
    }));
    await database.tasks.bulkPut(tasks);

    const started = performance.now();
    const backup = await localDataService.exportBackup();
    const preview = localDataService.inspectBackup(backup);
    const elapsedMs = performance.now() - started;

    expect(preview.counts.tasks).toBe(10_000);
    expect(preview.records).toBe(10_000);
    expect(backup).not.toContain("stress-account");
    expect(backup).not.toContain("stress-device");
    expect(elapsedMs).toBeLessThan(15_000);
  }, 20_000);
});
