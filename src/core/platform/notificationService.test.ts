import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalDateKey } from "../domain/entity";

const mocks = vi.hoisted(() => ({
  isNative: true,
  platform: "android",
  focusEnabled: true,
  tasksEnabled: true,
  habitsEnabled: true,
  globallyEnabled: true,
  displayPermission: "granted" as "granted" | "denied",
  exactAlarm: "granted" as "granted" | "denied",
  schedule: vi.fn(async ({ notifications }: { notifications: unknown[] }) => ({ notifications, warning: false })),
  cancel: vi.fn(async () => undefined),
  checkPermissions: vi.fn(async () => ({ display: "granted" })),
  requestPermissions: vi.fn(async () => ({ display: "granted" })),
  checkExactNotificationSetting: vi.fn(async () => ({ exact_alarm: "granted" })),
  createChannel: vi.fn(async () => undefined),
  changeExactNotificationSetting: vi.fn(async () => ({ exact_alarm: "granted" })),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => mocks.isNative, getPlatform: () => mocks.platform },
}));

vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: {
    schedule: mocks.schedule,
    cancel: mocks.cancel,
    getPending: async () => ({ notifications: [{ id: 987 }] }),
    checkPermissions: async () => ({ display: mocks.displayPermission }),
    requestPermissions: mocks.requestPermissions,
    checkExactNotificationSetting: async () => ({ exact_alarm: mocks.exactAlarm }),
    createChannel: mocks.createChannel,
    changeExactNotificationSetting: mocks.changeExactNotificationSetting,
  },
}));

vi.mock("../../features/tasks/data/settingsRepository", () => ({
  settingsRepository: {
    get: async () => ({ notifications: { enabled: mocks.globallyEnabled, focus: mocks.focusEnabled, tasks: mocks.tasksEnabled, habits: mocks.habitsEnabled } }),
  },
}));

import { notificationService } from "./notificationService";
import type { FocusSession } from "../../features/focus/domain/focusSession";
import type { Reminder } from "../sync/syncOperation";
import { database } from "../database/database";
import type { Habit } from "../../features/habits/domain/habit";

function focusSession(overrides: Partial<FocusSession> = {}): FocusSession {
  return {
    id: "focus-test",
    phase: "focus",
    taskId: "task-test",
    habitId: null,
    mode: "pomodoro25",
    plannedSeconds: 25 * 60,
    focusedSeconds: 0,
    pausedSeconds: 0,
    startedAt: new Date().toISOString(),
    endedAt: null,
    completedNaturally: false,
    pausedAt: null,
    userId: null,
    deviceId: "device-test",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    version: 1,
    ...overrides,
  };
}

function reminder(entityType: Reminder["entityType"], schedule: Reminder["schedule"]): Reminder {
  const now = new Date().toISOString();
  return {
    id: `${entityType}-reminder`,
    entityType,
    entityId: `${entityType}-1`,
    schedule,
    enabled: true,
    userId: null,
    deviceId: "device-test",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    version: 1,
  };
}

beforeEach(() => {
  mocks.isNative = true;
  mocks.platform = "android";
  mocks.focusEnabled = true;
  mocks.tasksEnabled = true;
  mocks.habitsEnabled = true;
  mocks.globallyEnabled = true;
  mocks.displayPermission = "granted";
  mocks.exactAlarm = "granted";
  mocks.requestPermissions.mockResolvedValue({ display: "granted" });
  mocks.schedule.mockImplementation(async ({ notifications }) => ({ notifications, warning: false }));
  mocks.createChannel.mockResolvedValue(undefined);
  mocks.changeExactNotificationSetting.mockResolvedValue({ exact_alarm: "granted" });
});

afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all([database.habits.clear(), database.habitEntries.clear()]);
});

describe("Focus end notifications", () => {
  it("cancels all pending app notifications while the master switch is off", async () => {
    mocks.globallyEnabled = false;
    const result = await notificationService.applyPreferences({
      enabled: false, tasks: true, habits: true, focus: true, morning: true, morningTime: "08:00",
      evening: true, eveningTime: "20:00", weekly: true, weeklyDay: 6, weeklyTime: "18:00",
    }, false);
    expect(result).toBe(true);
    expect(mocks.cancel).toHaveBeenCalledWith({ notifications: [{ id: 987 }] });
    expect(mocks.schedule).not.toHaveBeenCalled();
  });
  it("schedules an exact Android notification when permission is available", async () => {
    const result = await notificationService.scheduleFocusEnd(focusSession(), "Подготовить отчёт");

    expect(result).toBe("scheduled");
    expect(mocks.schedule).toHaveBeenCalledWith({ notifications: [expect.objectContaining({
      title: "Фокус завершён",
      body: "Подготовить отчёт · отрезок времени закончился",
      isExactNotification: true,
      schedule: expect.objectContaining({ allowWhileIdle: true }),
      channelId: "segodnya-focus",
    })] });
  });

  it("keeps a completion reminder when Android exact-alarm access is denied", async () => {
    mocks.exactAlarm = "denied";

    const result = await notificationService.scheduleFocusEnd(focusSession(), "Позвонить врачу");

    expect(result).toBe("inexact");
    expect(mocks.schedule).toHaveBeenCalledWith({ notifications: [expect.objectContaining({ isExactNotification: false })] });
  });

  it("does not schedule a paused session and cancels its old reminder", async () => {
    const result = await notificationService.scheduleFocusEnd(focusSession({ pausedAt: new Date().toISOString() }), "Фокус");

    expect(result).toBe("not-applicable");
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it("cancels reminders when Focus notifications are disabled", async () => {
    mocks.focusEnabled = false;

    const result = await notificationService.scheduleFocusEnd(focusSession(), "Фокус");

    expect(result).toBe("disabled");
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it("reports denied notification permission without scheduling", async () => {
    mocks.displayPermission = "denied";
    mocks.requestPermissions.mockResolvedValue({ display: "denied" });

    const result = await notificationService.scheduleFocusEnd(focusSession(), "Фокус");

    expect(result).toBe("permission-denied");
    expect(mocks.requestPermissions).toHaveBeenCalledOnce();
    expect(mocks.schedule).not.toHaveBeenCalled();
  });
});

describe("task and habit reminders", () => {
  it("cancels the old task notification before rejecting a reminder moved into the past", async () => {
    const item = reminder("task", { kind: "at", at: new Date(Date.now() - 60_000).toISOString() });

    const scheduled = await notificationService.scheduleReminder(item, "Старое напоминание");

    expect(scheduled).toBe(false);
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it("replaces an existing one-time task reminder with the updated time and title", async () => {
    const item = reminder("task", { kind: "at", at: new Date(Date.now() + 60 * 60_000).toISOString() });

    const scheduled = await notificationService.scheduleReminder(item, "Обновлённый звонок");

    expect(scheduled).toBe(true);
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect(mocks.schedule).toHaveBeenCalledWith({ notifications: [expect.objectContaining({
      title: "Сегодня · напоминание",
      body: "Обновлённый звонок",
      extra: expect.objectContaining({ reminderId: "task-reminder", entityId: "task-1" }),
    })] });
  });

  it("cancels the previous habit schedule and creates upcoming notifications at its local time", async () => {
    const item = reminder("habit", { kind: "localTime", time: "23:59", days: [] });

    const scheduled = await notificationService.scheduleReminder(item, "Прочитать главу");

    expect(scheduled).toBe(true);
    expect(mocks.cancel).toHaveBeenCalledOnce();
    const call = mocks.schedule.mock.calls[0]?.[0];
    expect(call?.notifications.length).toBeGreaterThan(0);
    for (const notification of call?.notifications ?? []) {
      const at = new Date((notification as { schedule: { at: Date } }).schedule.at);
      expect(at.getHours()).toBe(23);
      expect(at.getMinutes()).toBe(59);
      expect((notification as { extra: { reminderId: string } }).extra.reminderId).toBe("habit-reminder");
    }
  });

  it("does not schedule reminders for a paused habit", async () => {
    const now = new Date().toISOString();
    const paused: Habit = {
      id: "habit-1", title: "Отдых", description: "", type: "boolean", targetValue: 1, unit: "",
      schedule: { mode: "daily" }, scheduleHistory: [], goalId: null, areaId: null, status: "paused",
      pausedUntil: null, timeOfDay: null, order: 1, reminderId: "habit-reminder", userId: null, deviceId: null,
      createdAt: now, updatedAt: now, deletedAt: null, version: 1,
    };
    await database.habits.put(paused);

    const scheduled = await notificationService.scheduleReminder(reminder("habit", { kind: "localTime", time: "23:59", days: [] }), paused.title);

    expect(scheduled).toBe(false);
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it("uses the actual custom habit schedule instead of notifying every day", async () => {
    const today = new Date();
    const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}` as LocalDateKey;
    const now = new Date().toISOString();
    const custom: Habit = {
      id: "habit-1", title: "Раз в три дня", description: "", type: "boolean", targetValue: 1, unit: "",
      schedule: { mode: "custom", interval: 3, intervalUnit: "day", anchorDate: key },
      scheduleHistory: [{ from: key, through: null, status: "active", schedule: { mode: "custom", interval: 3, intervalUnit: "day", anchorDate: key }, habitType: "boolean", targetValue: 1, unit: "" }],
      goalId: null, areaId: null, status: "active", pausedUntil: null, timeOfDay: null, order: 1, reminderId: "habit-reminder",
      userId: null, deviceId: null, createdAt: now, updatedAt: now, deletedAt: null, version: 1,
    };
    await database.habits.put(custom);

    const scheduled = await notificationService.scheduleReminder(reminder("habit", { kind: "localTime", time: "23:59", days: [] }), custom.title);

    expect(scheduled).toBe(true);
    const notifications = mocks.schedule.mock.calls[0]?.[0].notifications as Array<{ schedule: { at: Date } }>;
    expect(notifications.length).toBeGreaterThan(0);
    for (const notification of notifications) {
      const at = notification.schedule.at;
      const deltaDays = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate(), 12).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12).getTime()) / 86_400_000);
      expect(deltaDays % 3).toBe(0);
    }
  });

});


describe("Android notification runtime", () => {
  it("reports Android display and exact-alarm permission state", async () => {
    mocks.displayPermission = "granted";
    mocks.exactAlarm = "denied";
    await expect(notificationService.runtimeStatus()).resolves.toEqual({ display: "granted", exactAlarm: "denied" });
  });
});
