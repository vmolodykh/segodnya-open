import { database, SCHEMA_VERSION } from "./database";
import { taskSchema } from "../../features/tasks/domain/task";

const backupCollections = [
  "tasks", "steps", "habits", "habitEntries", "focusSessions", "projects", "goals", "areas",
  "dailyPlans", "weeklyPlans", "weeklyOutcomes", "reviews", "reminders",
] as const;

type BackupCollectionName = (typeof backupCollections)[number];
type ParsedBackup = {
  schemaVersion: number;
  exportedAt: string | null;
  isBaselineV2Backup: boolean;
  settings: Record<string, unknown>[] | undefined;
  collections: Record<BackupCollectionName, Record<string, unknown>[]>;
};

export type BackupPreview = {
  schemaVersion: number;
  exportedAt: string | null;
  records: number;
  settingsIncluded: boolean;
  legacyBaseline: boolean;
  counts: Record<BackupCollectionName, number>;
};

function portableRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => ({
    ...row,
    ...(Object.hasOwn(row, "userId") ? { userId: null } : {}),
    ...(Object.hasOwn(row, "deviceId") ? { deviceId: null } : {}),
  }));
}

async function exportCollection(name: BackupCollectionName): Promise<Record<string, unknown>[]> {
  return portableRows(await database.table(name).toArray() as Record<string, unknown>[]);
}

function parseBackup(json: string): ParsedBackup {
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    throw new Error("Файл не является корректным JSON");
  }

  const isBaselineV2Backup = isRecord(input) && input.app === undefined && input.schemaVersion === 2 && input.backupVersion === undefined;
  if (!isRecord(input) || (!isBaselineV2Backup && input.app !== "segodnya") ||
      typeof input.schemaVersion !== "number" || input.schemaVersion < 1 ||
      input.schemaVersion > SCHEMA_VERSION || (input.backupVersion !== undefined && input.backupVersion !== 1)) {
    throw new Error("Это не поддерживаемая копия данных «Сегодня»");
  }

  const parsed = {} as Record<BackupCollectionName, Record<string, unknown>[]>;
  for (const name of backupCollections) {
    const rows = input[name];
    if (rows === undefined) {
      if (isBaselineV2Backup && name !== "tasks" && name !== "steps") {
        parsed[name] = [];
        continue;
      }
      throw new Error(`В копии отсутствует раздел «${name}»`);
    }
    if (!Array.isArray(rows) || !rows.every((row) => isRecord(row) && typeof row.id === "string")) {
      throw new Error(`Раздел «${name}» повреждён`);
    }
    try {
      parsed[name] = rows.map((row) => normalizeBackupRow(name, row));
    } catch {
      throw new Error(`Раздел «${name}» содержит повреждённые данные`);
    }
  }

  const settings = input.settings;
  if (settings !== undefined && (!Array.isArray(settings) || !settings.every((row) => isRecord(row) && row.id === "main" && ["light", "dark", "system"].includes(String(row.theme)) && ["normal", "large", "very-large"].includes(String(row.textSize)) && (row.notifications === undefined || isNotificationPreferences(row.notifications))))) {
    throw new Error("Раздел настроек повреждён");
  }

  return {
    schemaVersion: input.schemaVersion,
    exportedAt: typeof input.exportedAt === "string" ? input.exportedAt : null,
    isBaselineV2Backup,
    settings: settings as Record<string, unknown>[] | undefined,
    collections: parsed,
  };
}

function normalizeBackupRow(name: BackupCollectionName, row: Record<string, unknown>): Record<string, unknown> {
  if (name === "tasks") {
    const task = taskSchema.parse(row) as unknown as Record<string, unknown>;
    return { ...task, userId: null, deviceId: null };
  }

  const normalized: Record<string, unknown> = name === "steps" || name === "reminders"
    ? { ...row, userId: row.userId ?? null, deviceId: row.deviceId ?? null, deletedAt: row.deletedAt ?? null, version: row.version ?? 1 }
    : { ...row };

  if (typeof normalized.createdAt !== "string" || typeof normalized.updatedAt !== "string" ||
      typeof normalized.version !== "number" || !(normalized.userId === null || typeof normalized.userId === "string") ||
      !(normalized.deviceId === null || typeof normalized.deviceId === "string") ||
      !(normalized.deletedAt === null || typeof normalized.deletedAt === "string")) {
    throw new Error("общие поля повреждены");
  }

  const stringField = (key: string) => typeof normalized[key] === "string";
  switch (name) {
    case "steps":
      if (!stringField("taskId") || !stringField("title") || typeof normalized.completed !== "boolean" || typeof normalized.order !== "number") throw new Error("шаг дела повреждён");
      break;
    case "habits":
      if (!stringField("title") || !["boolean", "count", "duration"].includes(String(normalized.type)) || typeof normalized.targetValue !== "number" || !isRecord(normalized.schedule) || !["active", "paused", "archived"].includes(String(normalized.status))) throw new Error("привычка повреждена");
      break;
    case "habitEntries":
      if (!stringField("habitId") || !/^\d{4}-\d{2}-\d{2}$/.test(String(normalized.localDate)) || typeof normalized.value !== "number" || !["completed", "partial", "skipped"].includes(String(normalized.status))) throw new Error("отметка привычки повреждена");
      break;
    case "focusSessions":
      if (!stringField("startedAt") || !["focus", "break"].includes(String(normalized.phase)) || !["pomodoro25", "long50", "custom", "stopwatch"].includes(String(normalized.mode)) || typeof normalized.focusedSeconds !== "number") throw new Error("фокус-сессия повреждена");
      break;
    case "projects":
      if (!stringField("title") || !["active", "paused", "completed", "archived"].includes(String(normalized.status))) throw new Error("проект повреждён");
      break;
    case "goals":
      if (!stringField("title") || !["active", "paused", "achieved", "abandoned", "archived"].includes(String(normalized.status))) throw new Error("цель повреждена");
      break;
    case "areas":
      if (!stringField("title") || typeof normalized.archived !== "boolean") throw new Error("сфера повреждена");
      break;
    case "dailyPlans":
      if (!stringField("localDate") || !Array.isArray(normalized.highlightTaskIds)) throw new Error("план дня повреждён");
      break;
    case "weeklyPlans":
      if (!stringField("weekStartDate")) throw new Error("план недели повреждён");
      break;
    case "weeklyOutcomes":
      if (!stringField("weeklyPlanId") || !stringField("title") || !["active", "achieved", "dropped"].includes(String(normalized.status))) throw new Error("результат недели повреждён");
      break;
    case "reviews":
      if (!stringField("periodKey") || !stringField("note") || !["daily", "weekly", "monthly"].includes(String(normalized.type))) throw new Error("обзор повреждён");
      break;
    case "reminders":
      if (!stringField("entityId") || !["task", "habit"].includes(String(normalized.entityType)) || typeof normalized.enabled !== "boolean" || !isRecord(normalized.schedule)) throw new Error("напоминание повреждено");
      break;
  }

  // Backups are portable snapshots. Account/device ownership is intentionally not restored.
  return { ...normalized, userId: null, deviceId: null };
}

export const localDataService = {
  async diagnostics() {
    const counts = await Promise.all(backupCollections.map(async (name) => [name, await database.table(name).count()] as const));
    return {
      schemaVersion: SCHEMA_VERSION,
      databaseReady: database.isOpen(),
      taskCount: counts.find(([name]) => name === "tasks")?.[1] ?? 0,
      stepCount: counts.find(([name]) => name === "steps")?.[1] ?? 0,
      totalRecords: counts.reduce((sum, [, count]) => sum + count, 0),
      counts: Object.fromEntries(counts) as Record<BackupCollectionName, number>,
    };
  },

  async exportBackup(): Promise<string> {
    const collections = Object.fromEntries(await Promise.all(backupCollections.map(async (name) => [name, await exportCollection(name)] as const)));
    return JSON.stringify(
      {
        app: "segodnya",
        backupVersion: 1,
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        settings: await database.settings.toArray(),
        ...collections,
      },
      null,
      2,
    );
  },

  inspectBackup(json: string): BackupPreview {
    const parsed = parseBackup(json);
    const counts = Object.fromEntries(backupCollections.map((name) => [name, parsed.collections[name].length])) as Record<BackupCollectionName, number>;
    return {
      schemaVersion: parsed.schemaVersion,
      exportedAt: parsed.exportedAt,
      records: Object.values(counts).reduce((sum, count) => sum + count, 0),
      settingsIncluded: parsed.settings !== undefined,
      legacyBaseline: parsed.isBaselineV2Backup,
      counts,
    };
  },

  async restoreBackup(json: string): Promise<{ records: number }> {
    const parsed = parseBackup(json);
    let records = 0;
    await database.transaction("rw", [...backupCollections, "settings", "syncOperations"], async () => {
      for (const name of backupCollections) {
        const table = database.table(name);
        await table.clear();
        const rows = parsed.collections[name];
        if (rows.length) await table.bulkPut(rows as never[]);
        records += rows.length;
      }
      if (parsed.settings !== undefined) {
        await database.settings.clear();
        if (parsed.settings.length) await database.settings.bulkPut(parsed.settings as never[]);
      }
      // A restored snapshot becomes the new local truth; stale queued writes must not overwrite it.
      await database.syncOperations.clear();
    });
    if (typeof window !== "undefined") window.dispatchEvent(new Event("segodnya-data-rescope"));
    return { records };
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotificationPreferences(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const time = (candidate: unknown) => typeof candidate === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(candidate);
  return (value.enabled === undefined || typeof value.enabled === "boolean") && ["tasks", "habits", "focus", "morning", "evening", "weekly"].every((key) => typeof value[key] === "boolean") &&
    time(value.morningTime) && time(value.eveningTime) && time(value.weeklyTime) &&
    typeof value.weeklyDay === "number" && Number.isInteger(value.weeklyDay) && value.weeklyDay >= 0 && value.weeklyDay <= 6;
}
