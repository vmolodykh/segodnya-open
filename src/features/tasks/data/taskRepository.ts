import { database } from "../../../core/database/database";
import {
  createTask,
  taskSchema,
  type Task,
  type TaskDraft,
  type TaskStep,
} from "../domain/task";
import { nextTaskOccurrence } from "../domain/recurrence";
import { localDate } from "../domain/task";
import type { LocalDateKey } from "../../../core/domain/entity";
import { reminderRepository } from "../../reminders/data/reminderRepository";
import { notificationService } from "../../../core/platform/notificationService";
import { queueSyncOperation } from "../../../core/sync/syncOperation";
import { persistSyncable } from "../../../core/sync/localMutation";
import { localDeviceId } from "../../../core/sync/deviceIdentity";

type TaskRepository = {
  all(): Promise<Task[]>;
  get(id: string): Promise<Task | undefined>;
  create(draft: TaskDraft): Promise<Task>;
  update(id: string, changes: Partial<TaskDraft>): Promise<Task>;
  complete(id: string): Promise<Task>;
  uncomplete(id: string): Promise<Task>;
  softDelete(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  reorder(id: string, order: number): Promise<void>;
  steps(taskId: string): Promise<TaskStep[]>;
  addStep(taskId: string, title: string): Promise<TaskStep>;
  toggleStep(id: string): Promise<void>;
  deleteStep(id: string): Promise<void>;
  count(): Promise<number>;
  schemaVersion(): Promise<number>;
  clearForTests(): Promise<void>;
  updateStatus(id: string, status: Task["status"]): Promise<Task>;
  duplicate(id: string): Promise<Task>;
};

async function persistTask(task: Task, operation: "CREATE" | "UPDATE" | "DELETE", base: Task | null = null): Promise<void> {
  const local = { ...task, deviceId: task.deviceId ?? localDeviceId() };
  await database.transaction("rw", [database.tasks, database.syncOperations], async () => {
    await database.tasks.put(local);
    await queueSyncOperation(local, "task", operation, base ? { ...base } : null);
  });
  if (typeof window !== "undefined") window.dispatchEvent(new Event("segodnya-data-changed"));
}

export const taskRepository: TaskRepository = {
  async all(): Promise<Task[]> {
    return (await database.tasks.toArray()).map((task) =>
      taskSchema.parse(task),
    );
  },
  async get(id: string): Promise<Task | undefined> {
    const task = await database.tasks.get(id);
    return task ? taskSchema.parse(task) : undefined;
  },
  async create(draft: TaskDraft): Promise<Task> {
    const task = createTask(draft);
    await persistTask(task, "CREATE");
    return task;
  },
  async update(id: string, changes: Partial<TaskDraft>): Promise<Task> {
    const current = await this.get(id);
    if (!current) throw new Error("Задача не найдена");
    const updatedAt = new Date().toISOString();
    let next = taskSchema.parse({
      ...current,
      ...changes,
      title: changes.title?.trim() ?? current.title,
      updatedAt,
      version: current.version + 1,
    });
    const postponed = current.scheduledDate !== null && (
      (next.scheduledDate !== null && next.scheduledDate > current.scheduledDate) ||
      (next.someday && !current.someday)
    );
    if (postponed) next = taskSchema.parse({ ...next, rescheduleCount: current.rescheduleCount + 1, lastRescheduledAt: updatedAt });
    await persistTask(next, "UPDATE", current);
    if (current.reminderId && changes.scheduledDate !== undefined && next.scheduledDate !== current.scheduledDate) {
      const reminder = await reminderRepository.get(current.reminderId);
      if (reminder?.schedule.kind === "at") {
        const previousAt = new Date(reminder.schedule.at);
        const time = `${String(previousAt.getHours()).padStart(2, "0")}:${String(previousAt.getMinutes()).padStart(2, "0")}`;
        await reminderRepository.setTaskReminder(id, next.scheduledDate ?? localDate(), time, reminder.id, next.title, false);
      }
    }
    return next;
  },
  async complete(id: string): Promise<Task> {
    return this.updateStatus(id, "completed");
  },
  async uncomplete(id: string): Promise<Task> {
    const result = await this.updateStatus(id, "active");
    const occurrences = await database.tasks.where("recurrenceSourceId").equals(id).toArray();
    for (const occurrence of occurrences) if (occurrence.status === "active" && !occurrence.deletedAt) await this.softDelete(occurrence.id);
    return result;
  },
  async softDelete(id: string): Promise<void> {
    const task = await this.get(id);
    if (!task) return;
    const now = new Date().toISOString();
    await persistTask({ ...task, deletedAt: now, updatedAt: now, version: task.version + 1 }, "DELETE", task);
    if (task.reminderId) await notificationService.cancelReminder(task.reminderId);
  },
  async restore(id: string): Promise<void> {
    const task = await this.get(id);
    if (!task) return;
    const now = new Date().toISOString();
    await persistTask({ ...task, deletedAt: null, updatedAt: now, version: task.version + 1 }, "UPDATE", task);
    if (task.reminderId) {
      const reminder = await reminderRepository.get(task.reminderId);
      if (reminder?.schedule.kind === "at") {
        const at = new Date(reminder.schedule.at); const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
        await reminderRepository.setTaskReminder(id, task.scheduledDate ?? localDate(), time, reminder.id, task.title, false);
      }
    }
  },
  async reorder(id: string, order: number): Promise<void> {
    const task = await this.get(id);
    if (!task) return;
    const now = new Date().toISOString();
    await persistTask({ ...task, order, updatedAt: now, version: task.version + 1 }, "UPDATE", task);
  },
  async steps(taskId: string): Promise<TaskStep[]> {
    return (await database.steps.where("taskId").equals(taskId).sortBy("order")).filter((step) => !step.deletedAt);
  },
  async addStep(taskId: string, title: string): Promise<TaskStep> {
    const step = {
      id: crypto.randomUUID(),
      taskId,
      title: title.trim(),
      completed: false,
      order: Date.now(),
      userId: null,
      deviceId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
      version: 1,
    };
    return persistSyncable(database.steps, "taskStep", step, "CREATE");
  },
  async toggleStep(id: string): Promise<void> {
    const step = await database.steps.get(id);
    if (step) await persistSyncable(database.steps, "taskStep", { ...step, completed: !step.completed, updatedAt: new Date().toISOString(), version: step.version + 1 });
  },
  async deleteStep(id: string): Promise<void> {
    const step = await database.steps.get(id);
    if (step) await persistSyncable(database.steps, "taskStep", { ...step, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), version: step.version + 1 }, "DELETE");
  },
  async count(): Promise<number> {
    return database.tasks.count();
  },
  async schemaVersion(): Promise<number> {
    return database.verno;
  },
  async clearForTests() {
    await database.delete();
    await database.open();
  },
  async duplicate(id: string): Promise<Task> {
    const task = await this.get(id);
    if (!task) throw new Error("Задача не найдена");
    const duplicate = await this.create({ title: task.title, note: task.note, scheduledDate: task.scheduledDate, deadline: task.deadline, priority: task.priority, isDailyHighlight: false, estimatedMinutes: task.estimatedMinutes, timeOfDay: task.timeOfDay, scheduledTime: task.scheduledTime, someday: task.someday, projectId: task.projectId, goalId: task.goalId, areaId: task.areaId, recurrenceRule: task.recurrenceRule, reminderId: null });
    const steps = await this.steps(task.id);
    for (const step of steps) await this.addStep(duplicate.id, step.title);
    return duplicate;
  },
  async updateStatus(id: string, status: Task["status"]) {
    const task = await this.get(id);
    if (!task) throw new Error("Задача не найдена");
    const complete = {
      ...task,
      status,
      completedAt: status === "completed" ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString(),
      version: task.version + 1,
    };
    await persistTask(complete, "UPDATE", task);
    if (task.reminderId) {
      if (status === "completed" || status === "archived") await notificationService.cancelReminder(task.reminderId);
      if (status === "active") {
        const reminder = await reminderRepository.get(task.reminderId);
        if (reminder?.schedule.kind === "at") { const at = new Date(reminder.schedule.at); const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`; await reminderRepository.setTaskReminder(id, task.scheduledDate ?? localDate(), time, reminder.id, task.title, false); }
      }
    }
    if (status === "completed" && task.recurrenceRule) {
      const occurrenceDate = nextTaskOccurrence(task, localDate() as LocalDateKey);
      if (occurrenceDate) {
        const existingOccurrence = await database.tasks.where("recurrenceSourceId").equals(task.id).filter((candidate) => candidate.scheduledDate === occurrenceDate && !candidate.deletedAt).first();
        if (!existingOccurrence) {
        const next = createTask({
          title: task.title, note: task.note, scheduledDate: occurrenceDate, deadline: null,
          priority: task.priority, isDailyHighlight: false, estimatedMinutes: task.estimatedMinutes,
          timeOfDay: task.timeOfDay, scheduledTime: task.scheduledTime, someday: false,
          projectId: task.projectId, goalId: task.goalId, areaId: task.areaId,
          recurrenceRule: task.recurrenceRule, reminderId: null,
        });
        const createdOccurrence = { ...next, recurrenceSourceId: task.id };
        await persistTask(createdOccurrence, "CREATE");
        if (task.reminderId) {
          const sourceReminder = await reminderRepository.get(task.reminderId);
          if (sourceReminder?.schedule.kind === "at" && sourceReminder.enabled && !sourceReminder.deletedAt) {
            const sourceAt = new Date(sourceReminder.schedule.at);
            const reminderTime = `${String(sourceAt.getHours()).padStart(2, "0")}:${String(sourceAt.getMinutes()).padStart(2, "0")}`;
            const nextReminder = await reminderRepository.setTaskReminder(
              createdOccurrence.id,
              occurrenceDate,
              reminderTime,
              null,
              createdOccurrence.title,
              false,
            );
            await this.update(createdOccurrence.id, { reminderId: nextReminder.id });
          }
        }
        }
      }
    }
    return complete;
  },
};
