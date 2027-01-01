import type { EntityKind, SyncableEntity } from "../domain/entity";
import { database } from "../database/database";

export type SyncOperation = {
  id: string;
  entityType: EntityKind;
  entityId: string;
  operation: "CREATE" | "UPDATE" | "DELETE";
  payloadVersion: number;
  queuedAt: string;
  retryCount: number;
  lastError: string | null;
  lastAttemptAt?: string | null;
  nextRetryAt?: string | null;
  baseSnapshot?: Record<string, unknown> | null;
  conflict?: { local: Record<string, unknown>; remote: Record<string, unknown>; fields: string[] };
};

const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 15 * 60_000;

export function syncRetryDelayMs(retryCount: number): number {
  const safeCount = Math.max(1, Math.floor(retryCount));
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (safeCount - 1));
}

export function nextSyncRetryAt(retryCount: number, now = Date.now()): string {
  return new Date(now + syncRetryDelayMs(retryCount)).toISOString();
}

export function syncOperationReady(operation: SyncOperation, now = Date.now()): boolean {
  if (operation.conflict) return false;
  if (!operation.nextRetryAt) return true;
  const next = Date.parse(operation.nextRetryAt);
  return Number.isNaN(next) || next <= now;
}

export async function queueSyncOperation(
  entity: { id: string; version: number; updatedAt: string },
  entityType: EntityKind,
  operation: SyncOperation["operation"],
  baseSnapshot?: Record<string, unknown> | null,
): Promise<void> {
  const id = `${entityType}:${entity.id}`;
  const previous = await database.syncOperations.get(id);
  const nextOperation = previous?.operation === "CREATE" && operation === "UPDATE"
    ? "CREATE"
    : operation;
  await database.syncOperations.put({
    id,
    entityType,
    entityId: entity.id,
    operation: nextOperation,
    payloadVersion: entity.version,
    queuedAt: entity.updatedAt,
    retryCount: 0,
    lastError: null,
    lastAttemptAt: null,
    nextRetryAt: null,
    baseSnapshot: previous ? previous.baseSnapshot ?? null : baseSnapshot ?? null,
  });
}

export type Reminder = SyncableEntity & {
  entityType: "task" | "habit"; entityId: string;
  schedule: { kind: "at"; at: string } | { kind: "localTime"; time: string; days: number[] };
  enabled: boolean;
};
