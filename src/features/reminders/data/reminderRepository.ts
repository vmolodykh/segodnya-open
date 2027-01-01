import { database } from "../../../core/database/database";
import type { Reminder } from "../../../core/sync/syncOperation";
import { notificationService } from "../../../core/platform/notificationService";
import { persistSyncable } from "../../../core/sync/localMutation";

export const reminderRepository = {
  get: (id: string) => database.reminders.get(id),
  async setTaskReminder(taskId: string, date: string, time: string, previousId?: string | null, title = "Пора вернуться к делу.", requestPermission = true): Promise<Reminder> {
    const [year, month, day] = date.split("-").map(Number); const [hour, minute] = time.split(":").map(Number);
    const at = new Date(year, month - 1, day, hour, minute).toISOString(); const now = new Date().toISOString();
    const old = previousId ? await database.reminders.get(previousId) : await database.reminders.where("entityId").equals(taskId).first();
    const reminder: Reminder = { id: old?.id ?? crypto.randomUUID(), userId: null, deviceId: null, entityType: "task", entityId: taskId, schedule: { kind: "at", at }, enabled: true, createdAt: old?.createdAt ?? now, updatedAt: now, deletedAt: null, version: (old?.version ?? 0) + 1 };
    await persistSyncable(database.reminders, "reminder", reminder, old ? "UPDATE" : "CREATE");
    await notificationService.scheduleReminder(reminder, title, requestPermission);
    return reminder;
  },
  async setHabitReminder(habitId: string, time: string, days: number[], previousId?: string | null, title = "Пора выполнить привычку."): Promise<Reminder> {
    const now = new Date().toISOString(); const old = previousId ? await database.reminders.get(previousId) : await database.reminders.where("entityId").equals(habitId).first();
    const reminder: Reminder = { id: old?.id ?? crypto.randomUUID(), userId: null, deviceId: null, entityType: "habit", entityId: habitId, schedule: { kind: "localTime", time, days }, enabled: true, createdAt: old?.createdAt ?? now, updatedAt: now, deletedAt: null, version: (old?.version ?? 0) + 1 };
    await persistSyncable(database.reminders, "reminder", reminder, old ? "UPDATE" : "CREATE");
    await notificationService.cancelReminder(reminder.id); await notificationService.scheduleReminder(reminder, title, true); return reminder;
  },
  async remove(id: string): Promise<void> { const old = await database.reminders.get(id); if (!old) return; const now = new Date().toISOString(); await persistSyncable(database.reminders, "reminder", { ...old, enabled: false, deletedAt: now, updatedAt: now, version: old.version + 1 }, "DELETE"); await notificationService.cancelReminder(id); },
};
