import { sameRtdbValue } from "./rtdbStateEquality";

export type FieldClock = {
  clock: number;
  deviceId: string;
  baseRevision: number;
};

export type SyncTask = Record<string, unknown> & {
  id: string | number;
  updatedAt?: number;
  fieldClocks?: Record<string, FieldClock>;
  deletedFields?: Record<string, FieldClock>;
};

export type MergeConflict = {
  taskId: string;
  field: string;
  localValue: unknown;
  remoteValue: unknown;
  winnerDeviceId: string;
};

export type TaskMerge = {
  tasks: SyncTask[];
  tombstones: Record<string, number>;
  conflicts: MergeConflict[];
};

const metadataFields = new Set(["id", "updatedAt", "fieldClocks", "deletedFields"]);

function isClock(value: unknown): value is FieldClock {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<FieldClock>;
  return Number.isFinite(candidate.clock) && typeof candidate.deviceId === "string";
}

function compareClock(left: FieldClock, right: FieldClock): number {
  if (left.clock !== right.clock) return left.clock - right.clock;
  const byDevice = left.deviceId.localeCompare(right.deviceId);
  if (byDevice) return byDevice;
  return left.baseRevision - right.baseRevision;
}

function versionOf(task: SyncTask, field: string, deviceId: string): FieldClock {
  const fieldClock = task.fieldClocks?.[field];
  const deletedClock = task.deletedFields?.[field];
  if (isClock(fieldClock) && (!isClock(deletedClock) || compareClock(fieldClock, deletedClock) >= 0)) return fieldClock;
  if (isClock(deletedClock)) return deletedClock;
  return {
    clock: Math.max(0, Number(task.updatedAt) || 0),
    deviceId: deviceId || "legacy",
    baseRevision: 0,
  };
}

function allFields(task: SyncTask): string[] {
  const fields = new Set(valueFields(task));
  Object.keys(task.fieldClocks || {}).forEach((field) => fields.add(field));
  Object.keys(task.deletedFields || {}).forEach((field) => fields.add(field));
  return [...fields].sort();
}

function valueFields(task: SyncTask): string[] {
  return Object.keys(task).filter((field) => !metadataFields.has(field) && !sameRtdbValue(task[field], undefined));
}

function maxTaskClock(task: SyncTask): number {
  return allFields(task).reduce((max, field) => Math.max(max, versionOf(task, field, "legacy").clock), Number(task.updatedAt) || 0);
}

export function nextTaskClock(now: number, lastClock: number, task?: SyncTask): number {
  return Math.max(now, lastClock + 1, task ? maxTaskClock(task) + 1 : 0);
}

export function stampChangedTaskFields(
  previousTasks: SyncTask[],
  nextTasks: SyncTask[],
  deviceId: string,
  baseRevision: number,
  clock: number,
): { tasks: SyncTask[]; changed: boolean } {
  const previous = new Map(previousTasks.map((task) => [String(task.id), task]));
  let changed = false;

  const tasks = nextTasks.map((source) => {
    const task: SyncTask = { ...source };
    for (const field of Object.keys(task)) {
      if (!metadataFields.has(field) && sameRtdbValue(task[field], undefined)) delete task[field];
    }
    const old = previous.get(String(task.id));
    const fieldClocks: Record<string, FieldClock> = { ...(old?.fieldClocks || {}), ...(task.fieldClocks || {}) };
    const deletedFields: Record<string, FieldClock> = { ...(old?.deletedFields || {}), ...(task.deletedFields || {}) };
    let taskChanged = false;

    if (old) {
      for (const field of valueFields(old)) {
        if (!Object.hasOwn(task, field) && !Object.hasOwn(deletedFields, field)) {
          deletedFields[field] = { clock, deviceId, baseRevision };
          taskChanged = true;
        }
      }
    }

    for (const field of valueFields(task)) {
      if (old && Object.hasOwn(old, field) && sameRtdbValue(old[field], task[field])) continue;
      fieldClocks[field] = { clock, deviceId, baseRevision };
      delete deletedFields[field];
      taskChanged = true;
    }

    if (!old && valueFields(task).length === 0) taskChanged = true;
    if (taskChanged) {
      for (const field of new Set([...valueFields(old || task), ...valueFields(task)])) {
        if (fieldClocks[field] || deletedFields[field]) continue;
        fieldClocks[field] = {
          clock: Math.max(0, Number(old?.updatedAt) || 0),
          deviceId: deviceId || "legacy",
          baseRevision: 0,
        };
      }
      task.fieldClocks = fieldClocks;
      task.deletedFields = deletedFields;
      task.updatedAt = Math.max(clock, Number(task.updatedAt) || 0);
      changed = true;
    }
    return task;
  });

  return { tasks, changed };
}

function mergeTask(local: SyncTask, remote: SyncTask, localDeviceId: string, remoteDeviceId: string, conflicts: MergeConflict[]): SyncTask {
  const merged: SyncTask = { ...local };
  const fieldClocks: Record<string, FieldClock> = {};
  const deletedFields: Record<string, FieldClock> = {};

  for (const field of [...new Set([...allFields(local), ...allFields(remote)])].sort()) {
    const localClock = versionOf(local, field, localDeviceId);
    const remoteClock = versionOf(remote, field, remoteDeviceId);
    const localDeleted = local.deletedFields?.[field] && isClock(local.deletedFields[field]);
    const remoteDeleted = remote.deletedFields?.[field] && isClock(remote.deletedFields[field]);
    const localHas = !sameRtdbValue(local[field], undefined) && !localDeleted;
    const remoteHas = !sameRtdbValue(remote[field], undefined) && !remoteDeleted;
    const localValue = localHas ? local[field] : undefined;
    const remoteValue = remoteHas ? remote[field] : undefined;
    // A record may predate a field. Only a versioned absence represents a removal.
    const localKnowsField = localHas || isClock(local.fieldClocks?.[field]) || Boolean(localDeleted);
    const remoteKnowsField = remoteHas || isClock(remote.fieldClocks?.[field]) || Boolean(remoteDeleted);
    const comparison = localKnowsField === remoteKnowsField
      ? compareClock(localClock, remoteClock)
      : Number(localKnowsField) - Number(remoteKnowsField);
    const chooseLocal = comparison > 0 || (comparison === 0 && (localHas !== remoteHas
      ? !localHas
      : String(localDeviceId).localeCompare(String(remoteDeviceId)) >= 0));
    const winnerClock = chooseLocal ? localClock : remoteClock;
    const winnerHas = chooseLocal ? localHas : remoteHas;
    const winnerValue = chooseLocal ? localValue : remoteValue;

    if (!sameRtdbValue(localValue, remoteValue) && localClock.baseRevision === remoteClock.baseRevision && localClock.deviceId !== remoteClock.deviceId) {
      conflicts.push({
        taskId: String(local.id),
        field,
        localValue,
        remoteValue,
        winnerDeviceId: winnerClock.deviceId,
      });
    }

    if (winnerHas) merged[field] = winnerValue;
    else delete merged[field];
    fieldClocks[field] = winnerClock;
    if (!winnerHas) deletedFields[field] = winnerClock;
  }

  merged.fieldClocks = fieldClocks;
  merged.deletedFields = deletedFields;
  merged.updatedAt = Math.max(Number(local.updatedAt) || 0, Number(remote.updatedAt) || 0, maxTaskClock(local), maxTaskClock(remote));
  return merged;
}

export function mergeTaskCollections(
  localTasks: SyncTask[],
  localTombstones: Record<string, number>,
  remoteTasks: SyncTask[],
  remoteTombstones: Record<string, number>,
  localDeviceId = "local",
  remoteDeviceId = "remote",
): TaskMerge {
  const local = new Map(localTasks.map((task) => [String(task.id), task]));
  const remote = new Map(remoteTasks.map((task) => [String(task.id), task]));
  const ids = new Set([...local.keys(), ...remote.keys(), ...Object.keys(localTombstones), ...Object.keys(remoteTombstones)]);
  const tasks: SyncTask[] = [];
  const tombstones: Record<string, number> = {};
  const conflicts: MergeConflict[] = [];

  for (const id of [...ids].sort()) {
    const left = local.get(id);
    const right = remote.get(id);
    const tombstone = Math.max(Number(localTombstones[id]) || 0, Number(remoteTombstones[id]) || 0);
    const merged = left && right
      ? mergeTask(left, right, localDeviceId, remoteDeviceId, conflicts)
      : { ...(left || right!) };
    const taskClock = merged ? maxTaskClock(merged) : 0;

    if (merged && taskClock > tombstone) tasks.push(merged);
    else if (tombstone > 0) tombstones[id] = tombstone;
  }

  return { tasks, tombstones, conflicts };
}

export function taskForExplicitRestore(task: SyncTask, deviceId: string, baseRevision: number, clock: number): SyncTask {
  const restored: SyncTask = { ...task };
  const fieldClocks: Record<string, FieldClock> = {};
  for (const field of valueFields(restored)) fieldClocks[field] = { clock, deviceId, baseRevision };
  restored.fieldClocks = fieldClocks;
  restored.deletedFields = {};
  restored.updatedAt = Math.max(clock, Number(restored.updatedAt) || 0);
  return restored;
}

export function scopedStorageKey(baseKey: string, uid: string | null): string {
  return uid ? `${baseKey}:account:${encodeURIComponent(uid)}` : baseKey;
}
