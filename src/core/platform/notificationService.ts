import { LocalNotifications, type LocalNotificationSchema } from "@capacitor/local-notifications";
import { Capacitor } from "@capacitor/core";
import { database, type NotificationPreferences } from "../database/database";
import { defaultNotificationPreferences, settingsRepository } from "../../features/tasks/data/settingsRepository";
import type { Reminder } from "../sync/syncOperation";
import { focusElapsedSeconds, type FocusSession } from "../../features/focus/domain/focusSession";
import { focusCompletionService } from "../../features/focus/data/focusCompletionService";
import { habitParametersForDate, habitWeeklyTargetMet, isHabitScheduledOn } from "../../features/habits/domain/habit";
import { weekStart } from "../../features/planning/domain/planning";
import type { LocalDateKey } from "../domain/entity";

function notificationId(key: string): number {
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) % 2_000_000_000 + 1;
}

async function allowed(request = true): Promise<boolean> {
  const state = await LocalNotifications.checkPermissions();
  if (state.display === "granted") return true;
  if (!request) return false;
  return (await LocalNotifications.requestPermissions()).display === "granted";
}

function dateKey(date: Date): string { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function routineId(category: "morning" | "evening" | "weekly", date: string): number { return notificationId(`routine:${category}:${date}`); }
function validTime(time: string): boolean { return /^([01]\d|2[0-3]):[0-5]\d$/.test(time); }

const notificationChannels = {
  reminders: "segodnya-reminders",
  focus: "segodnya-focus",
  routine: "segodnya-routine",
} as const;
let channelsReady = false;

async function ensureAndroidChannels(): Promise<void> {
  if (Capacitor.getPlatform() !== "android" || channelsReady) return;
  await LocalNotifications.createChannel({ id: notificationChannels.reminders, name: "Напоминания", description: "Дела и привычки", importance: 4, vibration: true });
  await LocalNotifications.createChannel({ id: notificationChannels.focus, name: "Фокус", description: "Завершение фокус-сессий и перерывов", importance: 5, vibration: true });
  await LocalNotifications.createChannel({ id: notificationChannels.routine, name: "Планирование", description: "Утреннее планирование, итоги дня и обзор недели", importance: 3, vibration: true });
  channelsReady = true;
}

export type NotificationRuntimeStatus = {
  display: "granted" | "denied" | "prompt" | "prompt-with-rationale" | string;
  exactAlarm: "granted" | "denied" | "not-applicable" | string;
};

export const notificationService = {
  async scheduleReminder(reminder: Reminder, title: string, requestPermission = true): Promise<boolean> {
    const preferences = (await settingsRepository.get()).notifications!;
    if (!preferences.enabled) { await this.cancelReminder(reminder.id); return false; }
    if (reminder.entityType === "task" && !preferences.tasks || reminder.entityType === "habit" && !preferences.habits) {
      await this.cancelReminder(reminder.id); return false;
    }
    // Clear notifications from an older schedule before validating or replacing it.
    await this.cancelReminder(reminder.id);
    if (!await allowed(requestPermission)) return false;
    await ensureAndroidChannels();
    if (reminder.schedule.kind === "at") {
      const at = new Date(reminder.schedule.at);
      if (!Number.isFinite(at.getTime()) || at.getTime() <= Date.now()) return false;
      const id = notificationId(`reminder:${reminder.id}`);
      await LocalNotifications.schedule({ notifications: [{ id, title: "Сегодня · напоминание", body: title, schedule: { at, allowWhileIdle: true }, channelId: notificationChannels.reminders, isExactNotification: false, extra: { kind: "reminder", reminderId: reminder.id, entityType: reminder.entityType, entityId: reminder.entityId } }] });
      return true;
    }
    const notifications = [];
    const [hour, minute] = reminder.schedule.time.split(":").map(Number);
    const habit = reminder.entityType === "habit" ? await database.habits.get(reminder.entityId) : undefined;
    if (habit && (habit.deletedAt || habit.status !== "active")) return false;
    const habitEntries = habit ? (await database.habitEntries.where("habitId").equals(habit.id).toArray()).filter((entry) => !entry.deletedAt) : [];
    for (let offset = 0; offset < 8; offset++) {
      const today = new Date(); const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12);
      const mondayIndex = (date.getDay() + 6) % 7;
      const key = dateKey(date) as LocalDateKey;
      if (habit) {
        if (!isHabitScheduledOn(habit, key)) continue;
        const parameters = habitParametersForDate(habit, key);
        if (parameters.schedule.mode === "xPerWeek" && habitWeeklyTargetMet(habit, habitEntries, weekStart(key))) continue;
      } else if (reminder.schedule.days.length && !reminder.schedule.days.includes(mondayIndex)) continue;
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
      if (at.getTime() <= Date.now()) continue;
      notifications.push({ id: notificationId(`reminder:${reminder.id}:${key}`), title: "Сегодня · привычка", body: title, schedule: { at, allowWhileIdle: true }, channelId: notificationChannels.reminders, isExactNotification: false, extra: { kind: "reminder", reminderId: reminder.id, entityType: reminder.entityType, entityId: reminder.entityId } });
    }
    if (notifications.length) await LocalNotifications.schedule({ notifications });
    return notifications.length > 0;
  },
  async cancelReminder(id: string): Promise<void> { const ids = [{ id: notificationId(`reminder:${id}`) }]; const today = new Date(); for (let offset = -1; offset < 9; offset++) { const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12); ids.push({ id: notificationId(`reminder:${id}:${date.getFullYear()}-${date.getMonth()+1}-${date.getDate()}`) }); } try { await LocalNotifications.cancel({ notifications: ids }); } catch { /* id may have fired */ } },
  async scheduleFocusEnd(session: FocusSession, title: string): Promise<"scheduled" | "inexact" | "permission-denied" | "disabled" | "not-applicable"> {
    const preferences = (await settingsRepository.get()).notifications ?? defaultNotificationPreferences;
    if (!preferences.enabled || !preferences.focus) { await this.cancelFocusEnd(session.id); return "disabled"; }
    if (!session.plannedSeconds || session.pausedAt) { await this.cancelFocusEnd(session.id); return "not-applicable"; }
    if (!await allowed()) return "permission-denied";
    await ensureAndroidChannels();
    const remaining = Math.max(1, session.plannedSeconds - focusElapsedSeconds(session));
    const id = notificationId(`focus:${session.id}`);
    try { await LocalNotifications.cancel({ notifications: [{ id }] }); } catch { /* no pending instance */ }
    const exactAllowed = Capacitor.getPlatform() !== "android" ||
      (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === "granted";
    const result = await LocalNotifications.schedule({ notifications: [{ id, title: session.phase === "break" ? "Перерыв завершён" : "Фокус завершён", body: `${title} · отрезок времени закончился`, schedule: { at: new Date(Date.now() + remaining * 1000), allowWhileIdle: true }, channelId: notificationChannels.focus, isExactNotification: exactAllowed, extra: { kind: "focus", sessionId: session.id } }] });
    if (!result.notifications.length) return "permission-denied";
    return !exactAllowed || result.warning ? "inexact" : "scheduled";
  },
  async openExactAlarmSettings(): Promise<boolean> {
    if (Capacitor.getPlatform() !== "android") return true;
    return (await LocalNotifications.changeExactNotificationSetting()).exact_alarm === "granted";
  },
  async applyPreferences(preferences: NotificationPreferences, requestPermission = true): Promise<boolean> {
    const reminders = await database.reminders.toArray();
    if (!preferences.enabled) {
      for (const reminder of reminders) await this.cancelReminder(reminder.id);
      for (const session of await database.focusSessions.toArray()) await this.cancelFocusEnd(session.id);
      try {
        const pending = await LocalNotifications.getPending();
        if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map(({ id }) => ({ id })) });
      } catch { /* Device may not expose a pending list; known app schedules were cancelled above. */ }
      const today = new Date(), routineIds = [];
      for (let offset = -1; offset <= 15; offset++) {
        const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12), key = dateKey(date);
        routineIds.push({ id: routineId("morning", key) }, { id: routineId("evening", key) }, { id: routineId("weekly", key) });
      }
      try { await LocalNotifications.cancel({ notifications: routineIds }); } catch { /* already absent */ }
      return true;
    }
    for (const reminder of reminders) {
      if (!preferences[reminder.entityType === "task" ? "tasks" : "habits"] || !reminder.enabled || reminder.deletedAt) await this.cancelReminder(reminder.id);
    }
    await focusCompletionService.reconcileExpired();
    const sessions = await database.focusSessions.toArray();
    for (const session of sessions) if (!preferences.focus || session.endedAt || session.deletedAt) await this.cancelFocusEnd(session.id);
    const routineIds = [];
    const today = new Date();
    for (let offset = -1; offset <= 15; offset++) {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12);
      const key = dateKey(date);
      routineIds.push({ id: routineId("morning", key) }, { id: routineId("evening", key) }, { id: routineId("weekly", key) });
    }
    try { await LocalNotifications.cancel({ notifications: routineIds }); } catch { /* some ids may not exist */ }
    const wantsNotifications = preferences.tasks || preferences.habits || preferences.focus || preferences.morning || preferences.evening || preferences.weekly;
    if (!wantsNotifications || !await allowed(requestPermission)) return !wantsNotifications;
    await ensureAndroidChannels();

    for (const reminder of reminders) {
      if (!reminder.enabled || reminder.deletedAt || !preferences[reminder.entityType === "task" ? "tasks" : "habits"]) continue;
      const entity = reminder.entityType === "task" ? await database.tasks.get(reminder.entityId) : await database.habits.get(reminder.entityId);
      if (entity && !entity.deletedAt) await this.scheduleReminder(reminder, entity.title, false);
    }
    if (preferences.focus) for (const session of sessions) if (!session.endedAt && !session.deletedAt) {
      const task = session.taskId ? await database.tasks.get(session.taskId) : undefined;
      const habit = session.habitId ? await database.habits.get(session.habitId) : undefined;
      await this.scheduleFocusEnd(session, task?.title ?? habit?.title ?? "Фокус");
    }
    const routineNotifications: LocalNotificationSchema[] = [];
    if (preferences.morning && validTime(preferences.morningTime) || preferences.evening && validTime(preferences.eveningTime) || preferences.weekly && validTime(preferences.weeklyTime)) {
      for (let offset = 0; offset < 15; offset++) {
        const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12);
        const key = dateKey(date);
        const addRoutine = (category: "morning" | "evening" | "weekly", time: string, title: string, body: string) => {
          if (!validTime(time)) return;
          const [hour, minute] = time.split(":").map(Number);
          const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
          if (at <= today || category === "weekly" && date.getDay() !== preferences.weeklyDay) return;
          routineNotifications.push({ id: routineId(category, key), title, body, schedule: { at, allowWhileIdle: true }, channelId: notificationChannels.routine, isExactNotification: false, extra: { kind: "routine", category } });
        };
        if (preferences.morning) addRoutine("morning", preferences.morningTime, "Сегодня · утренний план", "Пора выбрать главное и посмотреть на нагрузку дня.");
        if (preferences.evening) addRoutine("evening", preferences.eveningTime, "Сегодня · итоги дня", "Можно спокойно подвести итоги и перенести незавершённое.");
        if (preferences.weekly) addRoutine("weekly", preferences.weeklyTime, "Сегодня · обзор недели", "Подведи итоги недели и наметь следующие шаги.");
      }
    }
    if (routineNotifications.length) await LocalNotifications.schedule({ notifications: routineNotifications });
    return true;
  },
  async runtimeStatus(): Promise<NotificationRuntimeStatus> {
    const display = (await LocalNotifications.checkPermissions()).display;
    if (Capacitor.getPlatform() !== "android") return { display, exactAlarm: "not-applicable" };
    try {
      const exactAlarm = (await LocalNotifications.checkExactNotificationSetting()).exact_alarm;
      return { display, exactAlarm };
    } catch {
      return { display, exactAlarm: "denied" };
    }
  },
  async reconcileNativeSchedules(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    const preferences = (await settingsRepository.get()).notifications ?? defaultNotificationPreferences;
    return this.applyPreferences(preferences, false);
  },
  async cancelFocusEnd(sessionId: string): Promise<void> { try { await LocalNotifications.cancel({ notifications: [{ id: notificationId(`focus:${sessionId}`) }] }); } catch { /* no pending instance */ } },
};
