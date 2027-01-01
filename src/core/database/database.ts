import Dexie, { type Table } from "dexie";
import type { Task, TaskStep } from "../../features/tasks/domain/task";
import type { Habit, HabitEntry } from "../../features/habits/domain/habit";
import type { FocusSession } from "../../features/focus/domain/focusSession";
import type { Area, DailyPlan, Goal, Project, Review, WeeklyOutcome, WeeklyPlan } from "../../features/planning/domain/planning";
import type { Reminder, SyncOperation } from "../sync/syncOperation";

export type AppSettings = {
  id: "main";
  theme: "light" | "dark" | "system";
  textSize: "normal" | "large" | "very-large";
  locale?: string;
  firstDayOfWeek?: 0 | 1;
  notificationsEnabled?: boolean;
  notifications?: NotificationPreferences;
  focusPresets?: { short: number; long: number; custom: number };
  todayBlockOrder?: string[];
  hiddenTodayBlocks?: string[];
};

export type NotificationPreferences = {
  enabled: boolean;
  tasks: boolean;
  habits: boolean;
  focus: boolean;
  morning: boolean;
  morningTime: string;
  evening: boolean;
  eveningTime: string;
  weekly: boolean;
  weeklyDay: number;
  weeklyTime: string;
};

export class LocalDatabase extends Dexie {
  tasks!: Table<Task, string>;
  steps!: Table<TaskStep, string>;
  settings!: Table<AppSettings, string>;
  habits!: Table<Habit, string>;
  habitEntries!: Table<HabitEntry, string>;
  focusSessions!: Table<FocusSession, string>;
  projects!: Table<Project, string>;
  goals!: Table<Goal, string>;
  areas!: Table<Area, string>;
  dailyPlans!: Table<DailyPlan, string>;
  weeklyPlans!: Table<WeeklyPlan, string>;
  weeklyOutcomes!: Table<WeeklyOutcome, string>;
  reviews!: Table<Review, string>;
  reminders!: Table<Reminder, string>;
  syncOperations!: Table<SyncOperation, string>;

  constructor(name = "segodnya-local") {
    super(name);
    this.version(1).stores({
      tasks: "id, status, scheduledDate, deadline, deletedAt, order",
      steps: "id, taskId, order",
      settings: "id",
    });
    this.version(2)
      .stores({
        tasks:
          "id, status, scheduledDate, deadline, deletedAt, order, updatedAt",
        steps: "id, taskId, order",
        settings: "id",
      })
      .upgrade(async (tx) => {
        await tx
          .table("tasks")
          .toCollection()
          .modify((task: Record<string, unknown>) => {
            if (task.version === undefined) task.version = 1;
          });
      });
    this.version(3).stores({
      tasks: "id, status, scheduledDate, deadline, deletedAt, order, updatedAt, projectId, goalId, areaId, someday, recurrenceSourceId",
      steps: "id, taskId, order",
      settings: "id",
      habits: "id, status, deletedAt, goalId, areaId, updatedAt",
      habitEntries: "id, habitId, localDate, [habitId+localDate], deletedAt, updatedAt",
      focusSessions: "id, taskId, habitId, startedAt, endedAt, deletedAt",
      projects: "id, status, goalId, areaId, deadline, deletedAt, updatedAt",
      goals: "id, status, areaId, targetDate, deletedAt, updatedAt",
      areas: "id, archived, order, deletedAt, updatedAt",
      dailyPlans: "id, localDate, updatedAt",
      weeklyPlans: "id, weekStartDate, updatedAt",
      weeklyOutcomes: "id, weeklyPlanId, status, order, updatedAt",
      reviews: "id, type, periodKey, [type+periodKey], completedAt, updatedAt",
      reminders: "id, entityType, entityId, enabled, deletedAt, updatedAt",
      syncOperations: "id, entityType, entityId, operation, queuedAt, retryCount",
    }).upgrade(async (tx) => {
      await tx.table("tasks").toCollection().modify((task: Record<string, unknown>) => {
        task.timeOfDay ??= null;
        task.scheduledTime ??= null;
        task.someday ??= false;
        task.projectId ??= null;
        task.goalId ??= null;
        task.areaId ??= null;
        task.recurrenceRule ??= null;
        task.recurrenceSourceId ??= null;
        task.reminderId ??= null;
        task.userId ??= null;
        task.deviceId ??= null;
      });
    });
    this.version(4).stores({
      tasks: "id, status, scheduledDate, deadline, deletedAt, order, updatedAt, projectId, goalId, areaId, someday, recurrenceSourceId",
      steps: "id, taskId, order, updatedAt, userId, deletedAt, version",
      settings: "id",
      habits: "id, status, deletedAt, goalId, areaId, updatedAt",
      habitEntries: "id, habitId, localDate, [habitId+localDate], deletedAt, updatedAt",
      focusSessions: "id, taskId, habitId, startedAt, endedAt, deletedAt",
      projects: "id, status, goalId, areaId, deadline, deletedAt, updatedAt",
      goals: "id, status, areaId, targetDate, deletedAt, updatedAt",
      areas: "id, archived, order, deletedAt, updatedAt",
      dailyPlans: "id, localDate, updatedAt",
      weeklyPlans: "id, weekStartDate, updatedAt",
      weeklyOutcomes: "id, weeklyPlanId, status, order, updatedAt",
      reviews: "id, type, periodKey, [type+periodKey], completedAt, updatedAt",
      reminders: "id, entityType, entityId, enabled, deletedAt, updatedAt",
      syncOperations: "id, entityType, entityId, operation, queuedAt, retryCount",
    }).upgrade(async (tx) => {
      await tx.table("steps").toCollection().modify((step: Record<string, unknown>) => {
        step.userId ??= null;
        step.deviceId ??= null;
        step.deletedAt ??= null;
        step.version ??= 1;
      });
    });
    this.version(5).stores({
      tasks: "id, status, scheduledDate, deadline, deletedAt, order, updatedAt, projectId, goalId, areaId, someday, recurrenceSourceId",
      steps: "id, taskId, order, updatedAt, userId, deletedAt, version",
      settings: "id",
      habits: "id, status, deletedAt, goalId, areaId, updatedAt",
      habitEntries: "id, habitId, localDate, [habitId+localDate], deletedAt, updatedAt",
      focusSessions: "id, taskId, habitId, startedAt, endedAt, deletedAt",
      projects: "id, status, goalId, areaId, deadline, deletedAt, updatedAt",
      goals: "id, status, areaId, targetDate, deletedAt, updatedAt",
      areas: "id, archived, order, deletedAt, updatedAt",
      dailyPlans: "id, localDate, updatedAt",
      weeklyPlans: "id, weekStartDate, updatedAt",
      weeklyOutcomes: "id, weeklyPlanId, status, order, updatedAt",
      reviews: "id, type, periodKey, [type+periodKey], completedAt, updatedAt",
      reminders: "id, entityType, entityId, enabled, deletedAt, updatedAt",
      syncOperations: "id, entityType, entityId, operation, queuedAt, retryCount",
    }).upgrade(async (tx) => {
      await tx.table("tasks").toCollection().modify((task: Record<string, unknown>) => {
        task.rescheduleCount ??= 0;
        task.lastRescheduledAt ??= null;
      });
    });
    this.on("populate", async () => {
      await this.settings.put({
        id: "main",
        theme: "system",
        textSize: "normal",
      });
    });
  }
}

export const database = new LocalDatabase();
export const SCHEMA_VERSION = 5;
