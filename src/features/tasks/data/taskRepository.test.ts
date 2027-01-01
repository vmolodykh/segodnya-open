import { afterEach, describe, expect, it, vi } from "vitest";
import Dexie from "dexie";
import { database, LocalDatabase } from "../../../core/database/database";
import { taskRepository } from "./taskRepository";
import { localDate, type TaskDraft } from "../domain/task";

const reminderMocks = vi.hoisted(() => ({
  get: vi.fn(),
  setTaskReminder: vi.fn(),
  remove: vi.fn(),
}));
const notificationMocks = vi.hoisted(() => ({
  cancelReminder: vi.fn(async () => undefined),
}));

vi.mock("../../reminders/data/reminderRepository", () => ({ reminderRepository: reminderMocks }));
vi.mock("../../../core/platform/notificationService", () => ({ notificationService: notificationMocks }));

const draft: TaskDraft = {
  title: "Подготовить документы",
  note: "Проверить список",
  scheduledDate: null,
  deadline: "2026-10-02",
  priority: "high",
  isDailyHighlight: false,
  estimatedMinutes: 30,
};
afterEach(async () => {
  reminderMocks.get.mockReset();
  reminderMocks.setTaskReminder.mockReset();
  reminderMocks.remove.mockReset();
  notificationMocks.cancelReminder.mockClear();
  await database.tasks.clear();
  await database.steps.clear();
  await database.syncOperations.clear();
});

describe("local task repository and migrations", () => {
  it("creates, edits, completes, uncompletes, soft-deletes, and restores", async () => {
    const task = await taskRepository.create(draft);
    expect((await taskRepository.all()).map((t) => t.id)).toContain(task.id);
    const edited = await taskRepository.update(task.id, {
      title: "Обновить документы",
      scheduledDate: "2026-09-29",
    });
    expect(edited).toMatchObject({
      title: "Обновить документы",
      scheduledDate: "2026-09-29",
      deadline: "2026-10-02",
    });
    expect((await taskRepository.complete(task.id)).status).toBe("completed");
    expect((await taskRepository.uncomplete(task.id)).status).toBe("active");
    await taskRepository.softDelete(task.id);
    expect((await taskRepository.get(task.id))?.deletedAt).toBeTruthy();
    await taskRepository.restore(task.id);
    expect((await taskRepository.get(task.id))?.deletedAt).toBeNull();
  });

  it("creates the next recurring task and removes it when completion is undone", async () => {
    const today = localDate();
    const [year, month, day] = today.split("-").map(Number);
    const tomorrow = localDate(new Date(year, month - 1, day + 1, 12));
    const task = await taskRepository.create({ ...draft, scheduledDate: today, recurrenceRule: { frequency: "daily", interval: 1, weekdays: [], endDate: null, afterCompletion: false } });
    await taskRepository.complete(task.id);
    let occurrences = await database.tasks.where("recurrenceSourceId").equals(task.id).toArray();
    expect(occurrences.filter((item) => !item.deletedAt)).toHaveLength(1);
    expect(occurrences.find((item) => !item.deletedAt)?.scheduledDate).toBe(tomorrow);
    await taskRepository.uncomplete(task.id);
    occurrences = await database.tasks.where("recurrenceSourceId").equals(task.id).toArray();
    expect(occurrences.every((item) => Boolean(item.deletedAt))).toBe(true);
  });
  it("carries the reminder clock time to the next recurring occurrence", async () => {
    const today = localDate();
    const [year, month, day] = today.split("-").map(Number);
    const tomorrow = localDate(new Date(year, month - 1, day + 1, 12));
    reminderMocks.get.mockResolvedValue({
      id: "source-reminder",
      entityType: "task",
      entityId: "source-task",
      schedule: { kind: "at", at: new Date(year, month - 1, day, 9, 15).toISOString() },
      enabled: true,
    });
    reminderMocks.setTaskReminder.mockImplementation(async (taskId: string) => ({ id: `reminder-for-${taskId}` }));
    const source = await taskRepository.create({
      ...draft,
      scheduledDate: today,
      reminderId: "source-reminder",
      recurrenceRule: { frequency: "daily", interval: 1, weekdays: [], endDate: null, afterCompletion: false },
    });

    await taskRepository.complete(source.id);

    const occurrence = (await database.tasks.where("recurrenceSourceId").equals(source.id).toArray()).find((item) => !item.deletedAt);
    expect(occurrence?.scheduledDate).toBe(tomorrow);
    expect(reminderMocks.setTaskReminder).toHaveBeenCalledWith(occurrence?.id, tomorrow, "09:15", null, source.title, false);
    expect((await taskRepository.get(occurrence!.id))?.reminderId).toBe(`reminder-for-${occurrence!.id}`);
  });

  it("duplicates task details into a fresh active task without copying its reminder", async () => {
    const source = await taskRepository.create({
      ...draft,
      scheduledDate: "2026-09-29",
      isDailyHighlight: true,
      timeOfDay: "evening",
      scheduledTime: "19:30",
      projectId: "project-1",
      recurrenceRule: { frequency: "weekly", interval: 2, weekdays: [1, 3], endDate: null, afterCompletion: true },
      reminderId: "reminder-1",
    });
    await taskRepository.addStep(source.id, "Собрать документы");
    await taskRepository.addStep(source.id, "Проверить адрес");
    await taskRepository.complete(source.id);

    const duplicate = await taskRepository.duplicate(source.id);

    expect(duplicate.id).not.toBe(source.id);
    expect(duplicate).toMatchObject({
      title: source.title,
      note: source.note,
      scheduledDate: source.scheduledDate,
      deadline: source.deadline,
      priority: source.priority,
      isDailyHighlight: false,
      timeOfDay: source.timeOfDay,
      scheduledTime: source.scheduledTime,
      projectId: source.projectId,
      recurrenceRule: source.recurrenceRule,
      reminderId: null,
      status: "active",
      completedAt: null,
    });
    expect((await database.syncOperations.get(`task:${duplicate.id}`))?.operation).toBe("CREATE");
    expect((await taskRepository.steps(duplicate.id)).map((step) => ({ title: step.title, completed: step.completed })).sort((a, b) => a.title.localeCompare(b.title))).toEqual([
      { title: "Проверить адрес", completed: false },
      { title: "Собрать документы", completed: false },
    ]);
  });
  it("coalesces pending changes into one durable operation per task", async () => {
    const task = await taskRepository.create(draft);
    await taskRepository.update(task.id, { title: "Первое изменение" });
    const latest = await taskRepository.update(task.id, { title: "Последнее изменение" });
    let operations = await database.syncOperations.toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ entityType: "task", entityId: task.id, operation: "CREATE", payloadVersion: latest.version });
    await taskRepository.softDelete(task.id);
    operations = await database.syncOperations.toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0]?.operation).toBe("DELETE");
  });
  it("stamps local changes with a stable per-installation device identity", async () => {
    const first = await taskRepository.create(draft);
    const second = await taskRepository.create({ ...draft, title: "Вторая задача" });
    const firstStored = await database.tasks.get(first.id);
    const secondStored = await database.tasks.get(second.id);
    expect(firstStored?.deviceId).toEqual(expect.any(String));
    expect(secondStored?.deviceId).toBe(firstStored?.deviceId);
    expect((await database.syncOperations.get(`task:${first.id}`))?.baseSnapshot).toBeNull();
  });
  it("keeps a pending sync operation after the local database is reopened", async () => {
    const task = await taskRepository.create(draft);
    await taskRepository.update(task.id, { title: "Изменено офлайн" });
    const queued = await database.syncOperations.get(`task:${task.id}`);
    database.close();
    await database.open();
    expect(await database.tasks.get(task.id)).toMatchObject({ title: "Изменено офлайн" });
    expect(await database.syncOperations.get(`task:${task.id}`)).toEqual(queued);
  });
  it("keeps the first base snapshot while merging successive local updates", async () => {
    const task = await taskRepository.create(draft);
    await database.syncOperations.clear();
    const originalTitle = task.title;
    await taskRepository.update(task.id, { title: "Локальная правка" });
    await taskRepository.update(task.id, { note: "Изменено ещё одно поле" });
    const queued = await database.syncOperations.get(`task:${task.id}`);
    expect(queued?.baseSnapshot).toMatchObject({ title: originalTitle, note: draft.note });
  });
  it("counts only genuine postponements of planned tasks", async () => {
    const task = await taskRepository.create({ ...draft, scheduledDate: "2026-09-29" });
    const later = await taskRepository.update(task.id, { scheduledDate: "2026-09-30" });
    expect(later).toMatchObject({ rescheduleCount: 1, lastRescheduledAt: expect.any(String) });
    const earlier = await taskRepository.update(task.id, { scheduledDate: "2026-09-28" });
    expect(earlier.rescheduleCount).toBe(1);
    const someday = await taskRepository.update(task.id, { scheduledDate: null, someday: true });
    expect(someday.rescheduleCount).toBe(2);
  });
  it("persists steps and exposes the current schema version", async () => {
    const task = await taskRepository.create(draft);
    const step = await taskRepository.addStep(task.id, "Собрать справки");
    expect(await taskRepository.steps(task.id)).toEqual([step]);
    expect(await taskRepository.schemaVersion()).toBe(5);
    await taskRepository.toggleStep(step.id);
    expect((await taskRepository.steps(task.id))[0].completed).toBe(true);
    expect((await database.syncOperations.get(`taskStep:${step.id}`))?.operation).toBe("CREATE");
    await taskRepository.deleteStep(step.id);
    expect(await database.steps.get(step.id)).toMatchObject({ deletedAt: expect.any(String), version: 3 });
    expect((await database.syncOperations.get(`taskStep:${step.id}`))?.operation).toBe("DELETE");
  });

  it("migrates version 1 tasks and steps to the current schema", async () => {
    const name = "segodnya-migration-test";
    const legacy = new Dexie(name);
    legacy.version(1).stores({
      tasks: "id, status, scheduledDate, deadline, deletedAt, order",
      steps: "id, taskId, order",
      settings: "id",
    });
    await legacy.open();
    await legacy.table("tasks").put({
      id: "legacy-task",
      title: "Старая запись",
      note: "",
      status: "active",
      scheduledDate: null,
      deadline: null,
      priority: "none",
      isDailyHighlight: false,
      estimatedMinutes: null,
      order: 1,
      createdAt: "2026-09-28T12:00:00.000Z",
      updatedAt: "2026-09-28T12:00:00.000Z",
      completedAt: null,
      deletedAt: null,
    });
    await legacy.table("steps").put({ id: "legacy-step", taskId: "legacy-task", title: "Старый шаг", completed: false, order: 1, createdAt: "2026-09-28T12:00:00.000Z", updatedAt: "2026-09-28T12:00:00.000Z" });
    await legacy.close();

    const migrated = new LocalDatabase(name);
    await migrated.open();
    expect(migrated.verno).toBe(5);
    expect(await migrated.tasks.get("legacy-task")).toMatchObject({
      id: "legacy-task",
      version: 1,
      timeOfDay: null,
      scheduledTime: null,
      someday: false,
      projectId: null,
      rescheduleCount: 0,
      lastRescheduledAt: null,
    });
    expect(await migrated.steps.get("legacy-step")).toMatchObject({ userId: null, deviceId: null, deletedAt: null, version: 1 });
    await migrated.delete();
  });
});
