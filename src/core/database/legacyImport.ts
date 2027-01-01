import type { Table } from "dexie";
import { database } from "./database";
import { createTask, localDate, taskSchema, type Task, type TaskStep } from "../../features/tasks/domain/task";
import type { Habit, HabitEntry, HabitSchedule } from "../../features/habits/domain/habit";
import type { FocusSession } from "../../features/focus/domain/focusSession";
import type { LocalDateKey } from "../domain/entity";

type JsonRecord = Record<string, unknown>;
export type LegacySource = "dela" | "habits" | "focus";
export type LegacyPreview = { source: LegacySource; tasks: number; habits: number; entries: number; focusSessions: number; errors: string[] };
const record = (x: unknown): JsonRecord => x && typeof x === "object" && !Array.isArray(x) ? x as JsonRecord : {};
const list = (x: unknown): JsonRecord[] => Array.isArray(x) ? x.map(record) : Object.values(record(x)).map(record);
const keyedRecords = (x: unknown): [string, JsonRecord][] => Array.isArray(x)
  ? x.map((item, index) => { const row = record(item); return [String(row.id ?? index), row]; })
  : Object.entries(record(x)).map(([key, value]) => [key, record(value)]);
const timestamp = (value: unknown, fallback: string) => { const n = typeof value === "number" ? value : Date.parse(String(value ?? "")); return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : fallback; };
const syncMeta = (now: string) => ({ userId: null, deviceId: null, createdAt: now, updatedAt: now, deletedAt: null, version: 1 });
const localDateField = (x: unknown): LocalDateKey | null => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x as LocalDateKey : null;
const sourceState = (source: LegacySource, input: unknown): JsonRecord => {
  const root = record(input);
  if (source === "dela") return record(root.state);
  return root.state && typeof root.state === "object" ? record(root.state) : root;
};

async function addMissing<T extends { id: string }>(table: Table<T, string>, rows: T[]): Promise<number> {
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  if (!unique.length) return 0;
  const existing = new Set((await table.bulkGet(unique.map((row) => row.id)))
    .filter((row): row is T => row !== undefined)
    .map((row) => row.id));
  const missing = unique.filter((row) => !existing.has(row.id));
  if (missing.length) await table.bulkAdd(missing);
  return missing.length;
}

export function previewLegacyImport(source: LegacySource, input: unknown): LegacyPreview {
  const state = sourceState(source, input);
  const hasCollection = (value: unknown) => Array.isArray(value) || Boolean(value && typeof value === "object");
  if (source === "dela") {
    const rows = list(state.tasks);
    const errors = !hasCollection(state.tasks) ? ["В файле не найден список дел из приложения «Дела»."] : rows.flatMap((item, index) => typeof item.title === "string" && item.title.trim() ? [] : [`У дела №${index + 1} нет названия.`]);
    return { source, tasks: rows.length, habits: 0, entries: 0, focusSessions: 0, errors };
  }
  if (source === "habits") {
    const rows = list(state.habits);
    const logRows = keyedRecords(state.logs);
    const logs = logRows.map(([, item]) => item);
    const errors = !hasCollection(state.habits) ? ["В файле не найден список привычек."] : rows.flatMap((item, index) => typeof (item.name ?? item.title) === "string" && String(item.name ?? item.title).trim() ? [] : [`У привычки №${index + 1} нет названия.`]);
    const invalidLogs = logRows.flatMap(([key, item], index) => localDateField(item.date) ?? localDateField(key.split("__")[1]) ? [] : [`У отметки №${index + 1} не указана корректная дата.`]);
    return { source, tasks: 0, habits: rows.length, entries: logs.length, focusSessions: 0, errors: [...errors, ...invalidLogs] };
  }
  const rows = list(state.history);
  const errors = !hasCollection(state.history) ? ["В файле не найдена история Focus."] : rows.flatMap((item, index) => {
    const startedAt = Number(item.startedAt); const endedAt = Number(item.endedAt);
    return startedAt > 0 && endedAt >= startedAt && Number(item.durationMs) >= 0 ? [] : [`У сессии №${index + 1} повреждены даты или длительность.`];
  });
  return { source, tasks: 0, habits: 0, entries: 0, focusSessions: rows.length, errors };
}

export async function importLegacyData(source: LegacySource, input: unknown): Promise<LegacyPreview> {
  const validation = previewLegacyImport(source, input);
  if (validation.errors.length) throw new Error(validation.errors.join(" "));
  const state = sourceState(source, input); const now = new Date().toISOString();
  const tasks: Task[] = []; const steps: TaskStep[] = []; const habits: Habit[] = []; const entries: HabitEntry[] = []; const sessions: FocusSession[] = [];
  if (source === "dela") {
    for (const [index, old] of list(state.tasks).entries()) {
      const id = `legacy:dela:${String(old.id ?? index)}`; const done = Boolean(old.done) || old.status === "Готово";
      const scheduledDate = old.inbox ? null : localDateField(old.due) ?? (old.today && !done ? localDate() : null);
      const recurrence = record(old.recurrence);
      const recurring = recurrence.type && recurrence.type !== "none";
      const task = createTask({ title: String(old.title || "Без названия"), note: String(old.note || old.next || ""), scheduledDate, deadline: localDateField(old.due), priority: old.urgent ? "high" : old.important ? "medium" : "none", isDailyHighlight: old.mainDate === localDate() || Boolean(old.main && old.today), estimatedMinutes: null, timeOfDay: null, scheduledTime: typeof old.time === "string" && /^\d\d:\d\d$/.test(old.time) ? old.time : null, someday: false, projectId: null, goalId: null, areaId: null, recurrenceRule: recurring ? { frequency: recurrence.type === "weekly" ? "weekly" : recurrence.type === "monthly" ? "monthly" : recurrence.type === "yearly" ? "yearly" : recurrence.type === "custom" ? "custom" : "daily", interval: Math.max(1, Number(recurrence.interval) || 1), weekdays: Array.isArray(recurrence.days) ? recurrence.days.map(Number).filter((n) => n >= 0 && n <= 6) : [], endDate: null, afterCompletion: false } : null, reminderId: null }, new Date(timestamp(old.updatedAt, now)), id);
      tasks.push({ ...task, status: done ? "completed" : "active", completedAt: done ? timestamp(old.updatedAt, now) : null, order: Number(old.manualRank ?? old.order ?? index), version: 1 });
      for (const [stepIndex, rawStep] of (Array.isArray(old.steps) ? old.steps : []).entries()) { const step = record(rawStep); steps.push({ id: `legacy:dela:${String(old.id ?? index)}:step:${String(step.id ?? stepIndex)}`, taskId: id, title: String(step.text ?? step.title ?? "Шаг"), completed: Boolean(step.done ?? step.completed), order: Number(step.order ?? stepIndex), ...syncMeta(now) }); }
    }
  } else if (source === "habits") {
    const oldHabits = Object.fromEntries(keyedRecords(state.habits)); const oldLogs = Object.fromEntries(keyedRecords(state.logs));
    for (const [oldId, old] of keyedRecords(state.habits)) {
      const oldSchedule = record(old.schedule); const mode = String(oldSchedule.mode ?? "daily");
      const schedule: HabitSchedule = mode === "weekdays" ? { mode: "weekdays" } : mode === "days" ? { mode: "selectedWeekdays", weekdays: Array.isArray(oldSchedule.days) ? oldSchedule.days.map(Number).map((d) => d === 7 ? 6 : Math.max(0, d - 1)) : [] } : mode === "weekly" ? { mode: "xPerWeek", weeklyTarget: Number(oldSchedule.weeklyTarget) || 3 } : { mode: "daily" };
      const type = old.type === "count" ? "count" : old.type === "time" ? "duration" : "boolean";
      habits.push({ id: `legacy:habits:${oldId}`, title: String(old.name ?? old.title ?? "Привычка"), description: "", type, targetValue: Math.max(1, Number(old.target) || 1), unit: String(old.unit ?? (type === "duration" ? "мин" : "")), schedule, scheduleHistory: [], goalId: null, areaId: null, status: old.archived ? "archived" : old.pausedUntil ? "paused" : "active", pausedUntil: localDateField(old.pausedUntil), reminderId: null, timeOfDay: old.timeOfDay === "morning" || old.timeOfDay === "day" || old.timeOfDay === "evening" ? old.timeOfDay : null, order: Number(old.order) || 0, userId: null, deviceId: null, createdAt: timestamp(old.createdAt, now), updatedAt: timestamp(old.updatedAt, now), deletedAt: null, version: 1 });
    }
    for (const [key, value] of Object.entries(oldLogs)) {
      const old = record(value); const habitId = String(old.habitId ?? key.split("__")[0]); const date = localDateField(old.date) ?? localDateField(key.split("__")[1]); if (!date) continue;
      const oldHabit = record(oldHabits[habitId]); const numericValue = Math.max(0, Number(old.value) || 0);
      const status = old.status === "missed"
        ? "skipped"
        : oldHabit.type === "boolean" || oldHabit.type === "avoid"
          ? old.status === "done" ? "completed" : "skipped"
          : old.status === "done" || numericValue >= Math.max(1, Number(oldHabit.target) || 1)
            ? "completed"
            : old.status === "progress" || numericValue > 0 ? "partial" : "skipped";
      entries.push({ id: `legacy:habits:entry:${key}`, habitId: `legacy:habits:${habitId}`, localDate: date as HabitEntry["localDate"], value: numericValue, status, note: String(old.note ?? ""), userId: null, deviceId: null, createdAt: timestamp(old.createdAt, now), updatedAt: timestamp(old.updatedAt, now), deletedAt: null, version: 1 });
    }
  } else {
    for (const [oldId, old] of keyedRecords(state.history)) {
      const startMs = Number(old.startedAt); const endMs = Number(old.endedAt); if (!(startMs > 0 && endMs >= startMs)) continue;
      const startedAt = new Date(startMs).toISOString(); const endedAt = new Date(endMs).toISOString(); const id = `legacy:focus:${String(old.id ?? oldId)}`;
      const focusedSeconds = Math.max(0, Math.floor(Number(old.durationMs) / 1000));
      const sourceTaskId = old.taskId === null || old.taskId === undefined ? null : String(old.taskId);
      const linkedTask = sourceTaskId ? await database.tasks.get("legacy:dela:" + sourceTaskId) : undefined;
      sessions.push({ id, userId: null, deviceId: null, createdAt: startedAt, updatedAt: endedAt, deletedAt: null, version: 1, phase: "focus", taskId: linkedTask?.id ?? null, habitId: null, mode: "custom", plannedSeconds: focusedSeconds, focusedSeconds, pausedSeconds: Math.max(0, Math.floor((endMs - startMs) / 1000) - focusedSeconds), startedAt, endedAt, completedNaturally: true, pausedAt: null });
    }
  }
  const preview = previewLegacyImport(source, input);
  const imported = { tasks: 0, habits: 0, entries: 0, focusSessions: 0 };
  await database.transaction("rw", [database.tasks, database.steps, database.habits, database.habitEntries, database.focusSessions], async () => {
    imported.tasks = await addMissing(database.tasks, tasks.map((task) => taskSchema.parse(task)));
    await addMissing(database.steps, steps);
    imported.habits = await addMissing(database.habits, habits);
    imported.entries = await addMissing(database.habitEntries, entries);
    imported.focusSessions = await addMissing(database.focusSessions, sessions);
  });
  if (typeof window !== "undefined" && Object.values(imported).some((count) => count > 0)) {
    window.dispatchEvent(new Event("segodnya-data-rescope"));
  }
  return { ...preview, ...imported };
}
