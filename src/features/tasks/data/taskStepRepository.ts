import { database } from "../../../core/database/database";
import type { TaskStep } from "../domain/task";
import { persistSyncable } from "../../../core/sync/localMutation";

export const taskStepRepository = {
  list(taskId: string): Promise<TaskStep[]> {
    return database.steps.where("taskId").equals(taskId).sortBy("order").then((steps) => steps.filter((step) => !step.deletedAt));
  },
  async create(taskId: string, title: string): Promise<TaskStep> {
    const step: TaskStep = {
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
    await persistSyncable(database.steps, "taskStep", step, "CREATE");
    return step;
  },
  async toggle(id: string): Promise<void> {
    const step = await database.steps.get(id);
    if (step) await persistSyncable(database.steps, "taskStep", { ...step, completed: !step.completed, updatedAt: new Date().toISOString(), version: step.version + 1 });
  },
  async remove(id: string): Promise<void> {
    const step = await database.steps.get(id);
    if (step) await persistSyncable(database.steps, "taskStep", { ...step, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), version: step.version + 1 }, "DELETE");
  },
};
