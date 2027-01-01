import { z } from "zod";
import type { SyncMetadata } from "../../../core/domain/entity";

export const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    if (!value) return true;
    const [year, month, day] = value.split("-").map(Number);
    const candidate = new Date(Date.UTC(year, month - 1, day));
    return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day;
  }, "Некорректная календарная дата")
  .nullable();
const nullableId = z.string().nullable().default(null);
export const taskSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  note: z.string(),
  status: z.enum(["active", "completed", "cancelled", "archived"]),
  scheduledDate: localDateSchema,
  timeOfDay: z.enum(["morning", "day", "evening"]).nullable().default(null),
  scheduledTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  someday: z.boolean().default(false),
  deadline: localDateSchema,
  priority: z.enum(["none", "low", "medium", "high"]),
  isDailyHighlight: z.boolean(),
  estimatedMinutes: z.number().int().positive().nullable(),
  projectId: nullableId,
  goalId: nullableId,
  areaId: nullableId,
  recurrenceRule: z.object({
    frequency: z.enum(["daily", "weekly", "monthly", "yearly", "custom"]),
    interval: z.number().int().min(1).default(1),
    weekdays: z.array(z.number().int().min(0).max(6)).default([]),
    endDate: localDateSchema.default(null),
    afterCompletion: z.boolean().default(false),
  }).nullable().default(null),
  recurrenceSourceId: z.string().nullable().default(null),
  reminderId: nullableId,
  userId: nullableId,
  deviceId: nullableId,
  order: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable(),
  rescheduleCount: z.number().int().min(0).default(0),
  lastRescheduledAt: z.string().nullable().default(null),
  deletedAt: z.string().nullable(),
  version: z.number(),
});
export type Task = z.infer<typeof taskSchema>;
export type TaskStep = SyncMetadata & {
  id: string;
  taskId: string;
  title: string;
  completed: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
};
export type TaskDraft = Pick<
  Task,
  | "title"
  | "note"
  | "scheduledDate"
  | "deadline"
  | "priority"
  | "isDailyHighlight"
  | "estimatedMinutes"
> & Partial<Pick<Task,
  | "timeOfDay" | "scheduledTime" | "someday" | "projectId" | "goalId" | "areaId" | "recurrenceRule" | "reminderId"
>>;
export type TaskExtendedDraft = TaskDraft;

export const localDate = (date = new Date()): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export function createTask(
  draft: TaskDraft,
  now = new Date(),
  id: string = crypto.randomUUID(),
): Task {
  const timestamp = now.toISOString();
  return taskSchema.parse({
    ...draft,
    timeOfDay: draft.timeOfDay ?? null,
    scheduledTime: draft.scheduledTime ?? null,
    someday: draft.someday ?? false,
    projectId: draft.projectId ?? null,
    goalId: draft.goalId ?? null,
    areaId: draft.areaId ?? null,
    recurrenceRule: draft.recurrenceRule ?? null,
    recurrenceSourceId: null,
    reminderId: draft.reminderId ?? null,
    userId: null,
    deviceId: null,
    id,
    title: draft.title.trim(),
    status: "active",
    order: now.getTime(),
    createdAt: timestamp,
    updatedAt: timestamp,
    completedAt: null,
    rescheduleCount: 0,
    lastRescheduledAt: null,
    deletedAt: null,
    version: 1,
  });
}

export function inboxTasks(tasks: Task[]): Task[] {
  return tasks
    .filter(
      (task) =>
        task.status === "active" &&
        !task.deletedAt &&
        task.scheduledDate === null && !task.someday,
    )
    .sort((a, b) => a.order - b.order);
}

export function todayTasks(
  tasks: Task[],
  day = localDate(),
): { highlights: Task[]; others: Task[]; completed: Task[] } {
  const today = tasks.filter(
    (task) => !task.deletedAt && task.scheduledDate === day,
  );
  const active = today
    .filter((task) => task.status === "active")
    .sort((a, b) => a.order - b.order);
  return {
    highlights: active.filter((task) => task.isDailyHighlight),
    others: active.filter((task) => !task.isDailyHighlight),
    completed: today
      .filter((task) => task.status === "completed")
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")),
  };
}
