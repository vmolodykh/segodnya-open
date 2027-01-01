import { isCalendarEvent } from "../organizer/domain";
import { z } from "zod";
import { parseOrganizer, type OrganizerState } from "../organizer/domain";

const taskSchema = z.record(z.string(), z.unknown()).superRefine((task, context) => {
  const id = task.id;
  if ((typeof id !== "string" && typeof id !== "number") || String(id).length === 0) {
    context.addIssue({ code: "custom", message: "У задачи отсутствует идентификатор", path: ["id"] });
  }
  if (typeof task.title !== "string") context.addIssue({ code: "custom", message: "У задачи отсутствует текст", path: ["title"] });
  if (task.steps !== undefined && !Array.isArray(task.steps)) context.addIssue({ code: "custom", message: "Неверный список подзадач", path: ["steps"] });
});

const taskStateSchema = z.object({
  tasks: z.array(taskSchema).max(100_000),
  tombstones: z.record(z.string(), z.unknown()).default({}),
  ui: z.object({ theme: z.enum(["light", "dark"]).optional() }).passthrough().optional(),
}).passthrough().superRefine((state, context) => {
  const ids = new Set<string>();
  for (const [index, task] of state.tasks.entries()) {
    const id = String(task.id);
    if (ids.has(id)) context.addIssue({ code: "custom", message: "Повторяющийся идентификатор задачи", path: ["tasks", index, "id"] });
    ids.add(id);
    if (!Array.isArray(task.steps)) continue;
    const stepIds = new Set<string>();
    for (const [stepIndex, step] of task.steps.entries()) {
      if (!step || typeof step !== "object") continue;
      const stepRecord = step as Record<string, unknown>;
      if (stepRecord.id !== undefined) {
        const stepId = String(stepRecord.id);
        if (stepIds.has(stepId)) context.addIssue({ code: "custom", message: "Повторяющийся идентификатор шага", path: ["tasks", index, "steps", stepIndex, "id"] });
        stepIds.add(stepId);
      }
      if (!Array.isArray(stepRecord.children)) continue;
      const childIds = new Set<string>();
      for (const [childIndex, child] of stepRecord.children.entries()) {
        if (!child || typeof child !== "object") continue;
        const childId = (child as Record<string, unknown>).id;
        if (childId === undefined) continue;
        const normalizedId = String(childId);
        if (childIds.has(normalizedId)) context.addIssue({ code: "custom", message: "Повторяющийся идентификатор подзадачи", path: ["tasks", index, "steps", stepIndex, "children", childIndex, "id"] });
        childIds.add(normalizedId);
      }
    }
  }
});

export type BackupCounts = {
  tasks: number;
  taskSteps: number;
  taskSubsteps: number;
  taskTombstones: number;
  organizerEntities: number;
  categories: number;
  assignments: number;
  notes: number;
  reminders: number;
  occurrences: number;
  calendarEvents: number;
};

export type BackupPayload = {
  app: "Сегодня";
  formatVersion: 2;
  version: string;
  exportedAt: string;
  organizer: OrganizerState;
  state: z.infer<typeof taskStateSchema>;
  notificationSettings?: { allEnabled: boolean };
  meta?: Record<string, unknown>;
  backup?: {
    id: string;
    createdAt: string;
    source: "rtdb-confirmed";
    counts: BackupCounts;
    revisions: { state: number; organizer: number; notificationSettings: "confirmed" };
  };
  integrity?: { algorithm: "SHA-256"; canonicalization: "sorted-json-v1"; sha256: string };
  [key: string]: unknown;
};

export type ValidatedBackup = {
  payload: BackupPayload;
  counts: BackupCounts;
  integrity: "verified" | "legacy-unhashed";
  warnings: string[];
};

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function sha256Hex(input: string | ArrayBuffer): Promise<string> {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function countBackupRecords(state: z.infer<typeof taskStateSchema>, organizer: OrganizerState): BackupCounts {
  const entities = organizer.entities;
  const taskSteps = state.tasks.reduce((sum, task) => sum + (Array.isArray(task.steps) ? task.steps.length : 0), 0);
  const taskSubsteps = state.tasks.reduce((sum, task) => sum + (Array.isArray(task.steps)
    ? task.steps.reduce((stepSum, step) => stepSum + (step && typeof step === "object" && Array.isArray((step as Record<string, unknown>).children)
      ? ((step as Record<string, unknown>).children as unknown[]).length : 0), 0) : 0), 0);
  return {
    tasks: state.tasks.length,
    taskSteps,
    taskSubsteps,
    taskTombstones: Object.keys(state.tombstones).length,
    organizerEntities: entities.length,
    categories: entities.filter((item) => item.kind === "category").length,
    assignments: entities.filter((item) => item.kind === "assignment").length,
    notes: entities.filter((item) => item.kind === "note").length,
    reminders: entities.filter((item) => item.kind === "reminder").length,
    occurrences: entities.filter((item) => item.kind === "occurrence").length,
    calendarEvents: entities.filter((item) => isCalendarEvent(item)).length,
  };
}

export async function createVerifiedBackup(input: {
  version: string;
  exportedAt?: string;
  tasks: unknown;
  tombstones: unknown;
  theme?: unknown;
  organizer: unknown;
  notificationEnabled: boolean;
  stateRevision: number;
  organizerRevision: number;
  id?: string;
}): Promise<{ payload: BackupPayload; json: string; sha256: string; counts: BackupCounts }> {
  const state = taskStateSchema.parse({ tasks: input.tasks, tombstones: input.tombstones, ui: { theme: input.theme } });
  const organizer = parseOrganizer(input.organizer);
  const counts = countBackupRecords(state, organizer);
  const now = input.exportedAt || new Date().toISOString();
  const unsigned: BackupPayload = {
    app: "Сегодня",
    formatVersion: 2,
    version: input.version,
    exportedAt: now,
    organizer,
    state,
    notificationSettings: { allEnabled: input.notificationEnabled },
    backup: {
      id: input.id || crypto.randomUUID(),
      createdAt: now,
      source: "rtdb-confirmed",
      counts,
      revisions: { state: input.stateRevision, organizer: input.organizerRevision, notificationSettings: "confirmed" },
    },
  };
  const sha256 = await sha256Hex(canonicalJson(unsigned));
  const payload: BackupPayload = { ...unsigned, integrity: { algorithm: "SHA-256", canonicalization: "sorted-json-v1", sha256 } };
  return { payload, json: JSON.stringify(payload, null, 2), sha256, counts };
}

export async function inspectBackup(json: string): Promise<ValidatedBackup> {
  if (json.length > 50_000_000) throw new Error("Архив превышает допустимый размер 50 МБ");
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error("Файл не является корректным JSON"); }
  if (!raw || typeof raw !== "object" || (raw as Record<string, unknown>).app !== "Сегодня") throw new Error("Это не файл резервной копии «Сегодня»");
  const value = raw as Record<string, unknown>;
  if (value.formatVersion !== 2) throw new Error("Поддерживаются архивы Сегодня formatVersion 2");
  const state = taskStateSchema.parse(value.state);
  const organizer = parseOrganizer(value.organizer ?? { schemaVersion: 1, entities: [] });
  const counts = countBackupRecords(state, organizer);
  const warnings: string[] = [];
  if (!value.notificationSettings || typeof (value.notificationSettings as Record<string, unknown>).allEnabled !== "boolean") {
    warnings.push("В старом JSON нет общего переключателя уведомлений; текущее значение останется без изменения.");
  }
  if (!value.integrity) {
    warnings.push("Старый JSON не содержит контрольной суммы SHA-256.");
    return { payload: { ...value, state, organizer } as BackupPayload, counts, integrity: "legacy-unhashed", warnings };
  }
  const integrity = value.integrity as Record<string, unknown>;
  if (integrity.algorithm !== "SHA-256" || integrity.canonicalization !== "sorted-json-v1" || typeof integrity.sha256 !== "string") {
    throw new Error("Неизвестный формат проверки целостности архива");
  }
  const unsigned = { ...value };
  delete unsigned.integrity;
  if (await sha256Hex(canonicalJson(unsigned)) !== integrity.sha256.toLowerCase()) throw new Error("Контрольная сумма архива не совпадает");
  if (value.backup && typeof value.backup === "object") {
    const declared = (value.backup as Record<string, unknown>).counts;
    if (declared && canonicalJson(declared) !== canonicalJson(counts)) throw new Error("Состав записей архива не совпадает с манифестом");
  }
  return { payload: { ...value, state, organizer } as BackupPayload, counts, integrity: "verified", warnings };
}
