import { describe, expect, it } from "vitest";
import type { Habit, HabitEntry } from "../../habits/domain/habit";
import { createTask, type Task } from "../../tasks/domain/task";
import type { FocusSession } from "../../focus/domain/focusSession";
import type { Area, Project } from "../../planning/domain/planning";
import { reviewPeriod } from "./reviewPeriod";
import { areaReviewMetrics, focusTrend, habitTrend, projectReviewMetrics } from "./reviewMetrics";

const stamp = "2026-09-29T10:00:00.000Z";
const metadata = { userId: null, deviceId: null, createdAt: stamp, updatedAt: stamp, deletedAt: null, version: 1 };
const area: Area = { ...metadata, id: "area-health", title: "Здоровье", icon: "♡", order: 1, archived: false };
const project: Project = { ...metadata, id: "project-site", title: "Запустить сайт", description: "", goalId: null, areaId: area.id, status: "active", deadline: null, completedAt: null };
const habit: Habit = { ...metadata, id: "habit-water", title: "Вода", description: "", type: "count", targetValue: 2, unit: "стакана", schedule: { mode: "daily" }, scheduleHistory: [], goalId: null, areaId: area.id, status: "active", pausedUntil: null, timeOfDay: null, order: 1 };
const entries: HabitEntry[] = [
  { ...metadata, id: "entry-done", habitId: habit.id, localDate: "2026-09-29", value: 2, status: "completed", note: "" },
  { ...metadata, id: "entry-partial", habitId: habit.id, localDate: "2026-09-29", value: 1, status: "partial", note: "" },
];
const tasks: Task[] = [
  {
    ...createTask({ title: "Собрать макет", note: "", scheduledDate: "2026-09-29", deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null, projectId: project.id }, new Date(stamp), "task-completed"),
    status: "completed",
    completedAt: stamp,
  },
  createTask({ title: "Проверить публикацию", note: "", scheduledDate: "2026-09-30", deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null, projectId: project.id }, new Date(stamp), "task-active"),
];

const focusSessions: FocusSession[] = [
  { ...metadata, id: "focus-one", phase: "focus", taskId: null, habitId: null, mode: "pomodoro25", plannedSeconds: 1500, focusedSeconds: 1500, pausedSeconds: 0, startedAt: "2026-09-29T10:00:00.000Z", endedAt: "2026-09-29T10:25:00.000Z", completedNaturally: true, pausedAt: null },
  { ...metadata, id: "focus-two", phase: "focus", taskId: null, habitId: null, mode: "custom", plannedSeconds: 600, focusedSeconds: 600, pausedSeconds: 0, startedAt: "2026-09-29T12:00:00.000Z", endedAt: "2026-09-29T12:10:00.000Z", completedNaturally: true, pausedAt: null },
  { ...metadata, id: "break", phase: "break", taskId: null, habitId: null, mode: "pomodoro25", plannedSeconds: 300, focusedSeconds: 300, pausedSeconds: 0, startedAt: "2026-09-29T10:25:00.000Z", endedAt: "2026-09-29T10:30:00.000Z", completedNaturally: true, pausedAt: null },
];

const period = reviewPeriod("weekly", "2026-09-29");

describe("review metrics", () => {
  it("groups planned/completed tasks and habit entries by their assigned area", () => {
    expect(areaReviewMetrics(tasks, [habit], entries, [area], [project], period)).toEqual([
      { id: area.id, title: area.title, plannedTasks: 2, completedTasks: 1, habitEntries: 2, successfulHabitEntries: 1 },
    ]);
  });

  it("keeps dates with no habit entry at zero instead of counting them as skipped", () => {
    const trend = habitTrend(entries, [habit], period);
    expect(trend).toHaveLength(7);
    expect(trend.find((day) => day.date === "2026-09-29")).toEqual({ date: "2026-09-29", recorded: 2, successful: 1 });
    expect(trend.find((day) => day.date === "2026-09-28")).toEqual({ date: "2026-09-28", recorded: 0, successful: 0 });
  });

  it("shows project movement in the selected period and the next active action", () => {
    expect(projectReviewMetrics(tasks, [project], period)).toEqual([
      { project, plannedTasks: 2, completedTasks: 1, completedInPeriod: 1, nextAction: "Проверить публикацию" },
    ]);
  });

  it("groups only focus phases into a daily Focus trend", () => {
    const trend = focusTrend(focusSessions, period);
    expect(trend).toHaveLength(7);
    expect(trend.find((day) => day.date === "2026-09-29")?.focusedSeconds).toBe(2100);
    expect(trend.find((day) => day.date === "2026-09-28")?.focusedSeconds).toBe(0);
  });
});
