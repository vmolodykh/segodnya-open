import { afterEach, describe, expect, it } from "vitest";
import { database } from "../../../core/database/database";
import { taskRepository } from "../../tasks/data/taskRepository";
import { createTask, localDate } from "../../tasks/domain/task";
import { todayService } from "./todayService";
import { addLocalDays, habitCurrentStreak, type Habit } from "../../habits/domain/habit";
import type { LocalDateKey } from "../../../core/domain/entity";

afterEach(async () => { await database.tasks.clear(); await database.syncOperations.clear(); });

describe("10k task responsiveness", () => {
  it("loads and projects 10,000 local tasks without blocking on the full collection", async () => {
    const today = localDate() as LocalDateKey;
    const createdAt = new Date().toISOString();
    const tasks = Array.from({ length: 10_000 }, (_, index) => createTask({
      title: `Дело ${index}`,
      note: "",
      scheduledDate: index % 10 === 0 ? today : null,
      deadline: null,
      priority: "none",
      isDailyHighlight: index === 0,
      estimatedMinutes: null,
    }, new Date(createdAt), `perf-${index}`));
    const firstEntryDay = addLocalDays(today, -3_649);
    const entries = Array.from({ length: 3_650 }, (_, index) => ({
      id: `perf-entry-${index}`, habitId: "perf-habit", localDate: addLocalDays(firstEntryDay, index),
      value: 1, status: "completed" as const, note: "", userId: null, deviceId: null,
      createdAt, updatedAt: createdAt, deletedAt: null, version: 1,
    }));
    const habit: Habit = {
      id: "perf-habit", userId: null, deviceId: null, createdAt, updatedAt: createdAt,
      deletedAt: null, version: 1, title: "Ежедневная практика", description: "",
      type: "boolean", targetValue: 1, unit: "", schedule: { mode: "daily" },
      scheduleHistory: [{ from: firstEntryDay, through: null, status: "active", schedule: { mode: "daily" } }],
      goalId: null, areaId: null, status: "active", pausedUntil: null, timeOfDay: null, order: 1,
    };
    const sessions = Array.from({ length: 3_000 }, (_, index) => {
      const [year, month, date] = addLocalDays(today, -index).split("-").map(Number);
      const startedAt = new Date(year, month - 1, date, 10).toISOString();
      return {
        id: `perf-focus-${index}`, userId: null, deviceId: null, createdAt: startedAt,
        updatedAt: startedAt, deletedAt: null, version: 1, phase: "focus" as const,
        taskId: null, habitId: null, mode: "custom" as const, plannedSeconds: 600,
        focusedSeconds: 600, pausedSeconds: 0, startedAt,
        endedAt: new Date(Date.parse(startedAt) + 600_000).toISOString(),
        completedNaturally: true, pausedAt: null,
      };
    });
    await database.tasks.bulkPut(tasks);
    await database.habitEntries.bulkPut(entries);
    await database.focusSessions.bulkPut(sessions);

    const started = performance.now();
    const dayFrom = new Date(`${today}T00:00:00`);
    const dayThrough = new Date(dayFrom);
    dayThrough.setDate(dayThrough.getDate() + 1);
    const [loaded, loadedEntries, loadedSessions, todaySessions] = await Promise.all([
      taskRepository.all(), database.habitEntries.toArray(), database.focusSessions.toArray(),
      database.focusSessions.where("startedAt").between(dayFrom.toISOString(), dayThrough.toISOString(), true, false).toArray(),
    ]);
    const projection = todayService.forDate(loaded, today);
    const next = todayService.nextAction(loaded, today);
    const streak = habitCurrentStreak(habit, loadedEntries, today);
    const elapsed = performance.now() - started;

    expect(loaded).toHaveLength(10_000);
    expect(loadedEntries).toHaveLength(3_650);
    expect(loadedSessions).toHaveLength(3_000);
    expect(todaySessions).toHaveLength(1);
    expect(projection.others).toHaveLength(999);
    expect(next?.task.id).toBe("perf-0");
    expect(streak).toBe(3_650);
    expect(elapsed).toBeLessThan(5_000);
  }, 30_000);
});
