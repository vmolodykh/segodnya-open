import { database } from "../../../core/database/database";
import { persistSyncable } from "../../../core/sync/localMutation";
import { transitionHabitSchedule, type Habit, type HabitEntry, type HabitType } from "../domain/habit";
import { localDate } from "../../tasks/domain/task";

const stamp = () => new Date().toISOString();

export type HabitDraft = Pick<Habit, "title" | "description" | "type" | "targetValue" | "unit" | "schedule" | "goalId" | "areaId" | "timeOfDay">;

export const habitRepository = {
  all: () => database.habits.toArray(),
  async create(draft: HabitDraft): Promise<Habit> {
    const now = stamp();
    const habit: Habit = {
      ...draft, id: crypto.randomUUID(), userId: null, deviceId: null, createdAt: now, updatedAt: now,
      deletedAt: null, version: 1, scheduleHistory: [{
        from: localDate() as Habit["scheduleHistory"][number]["from"], through: null, status: "active",
        schedule: draft.schedule, habitType: draft.type, targetValue: draft.targetValue, unit: draft.unit,
      }], status: "active", pausedUntil: null, reminderId: null, order: Date.now(),
    };
    await persistSyncable(database.habits, "habit", habit, "CREATE");
    return habit;
  },
  async update(id: string, changes: Partial<Habit>): Promise<Habit> {
    const habit = await database.habits.get(id);
    if (!habit) throw new Error("Привычка не найдена");
    const schedule = changes.schedule ?? habit.schedule;
    const status = changes.status ?? habit.status;
    const type = changes.type ?? habit.type;
    const targetValue = changes.targetValue ?? habit.targetValue;
    const unit = changes.unit ?? habit.unit;
    const historyChanged = status !== habit.status || JSON.stringify(schedule) !== JSON.stringify(habit.schedule) ||
      type !== habit.type || targetValue !== habit.targetValue || unit !== habit.unit;
    const scheduleHistory = historyChanged
      ? transitionHabitSchedule(habit, status, schedule, localDate(new Date(stamp())) as Habit["scheduleHistory"][number]["from"], { type, targetValue, unit })
      : habit.scheduleHistory;
    const next = { ...habit, ...changes, scheduleHistory, title: changes.title?.trim() ?? habit.title, updatedAt: stamp(), version: habit.version + 1 };
    await persistSyncable(database.habits, "habit", next);
    return next;
  },
  async mark(habit: Habit, localDate: string, value: number, status: HabitEntry["status"]): Promise<HabitEntry> {
    const existing = await database.habitEntries.where("[habitId+localDate]").equals([habit.id, localDate]).first();
    const now = stamp();
    const entry: HabitEntry = { id: existing?.id ?? crypto.randomUUID(), habitId: habit.id, localDate: localDate as HabitEntry["localDate"], value, status,
      note: existing?.note ?? "", userId: null, deviceId: null, createdAt: existing?.createdAt ?? now, updatedAt: now, deletedAt: null, version: (existing?.version ?? 0) + 1 };
    await persistSyncable(database.habitEntries, "habitEntry", entry, existing ? "UPDATE" : "CREATE");
    return entry;
  },
  async clearEntry(habitId: string, localDate: string): Promise<void> {
    const existing = await database.habitEntries.where("[habitId+localDate]").equals([habitId, localDate]).first();
    if (!existing || existing.deletedAt) return;
    const now = stamp();
    await persistSyncable(database.habitEntries, "habitEntry", {
      ...existing, deletedAt: now, updatedAt: now, version: existing.version + 1,
    }, "DELETE");
  },
  entries: (habitId: string) => database.habitEntries.where("habitId").equals(habitId).sortBy("localDate"),
  async remove(id: string): Promise<void> {
    const now = stamp();
    const habit = await database.habits.get(id);
    if (!habit) return;
    await persistSyncable(database.habits, "habit", { ...habit, deletedAt: now, updatedAt: now, version: habit.version + 1 }, "DELETE");
  },
};

export function defaultHabitDraft(title: string, type: HabitType = "boolean"): HabitDraft {
  return { title, description: "", type, targetValue: 1, unit: type === "duration" ? "мин" : "", schedule: { mode: "daily" }, goalId: null, areaId: null, timeOfDay: null };
}
