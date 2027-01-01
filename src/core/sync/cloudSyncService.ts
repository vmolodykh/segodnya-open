import type { Table } from "dexie";
import { Capacitor } from "@capacitor/core";
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { database } from "../database/database";
import type { EntityKind, SyncableEntity } from "../domain/entity";
import { firebaseAuth } from "../platform/firebaseCore";
import { firestore } from "../platform/firebaseFirestore";
import { mergeConcurrentRecord, sameSyncContent } from "./mergeConcurrentRecord";
import { nextSyncRetryAt, syncOperationReady, type SyncOperation } from "./syncOperation";
import { authService } from "./authService";
import { localDeviceId } from "./deviceIdentity";

type CollectionSpec = { kind: EntityKind; collection: string; table: string };
const collections: CollectionSpec[] = [
  { kind: "task", collection: "tasks", table: "tasks" },
  { kind: "taskStep", collection: "taskSteps", table: "steps" },
  { kind: "habit", collection: "habits", table: "habits" },
  { kind: "habitEntry", collection: "habitEntries", table: "habitEntries" },
  { kind: "focusSession", collection: "focusSessions", table: "focusSessions" },
  { kind: "project", collection: "projects", table: "projects" },
  { kind: "goal", collection: "goals", table: "goals" },
  { kind: "area", collection: "areas", table: "areas" },
  { kind: "dailyPlan", collection: "dailyPlans", table: "dailyPlans" },
  { kind: "weeklyPlan", collection: "weeklyPlans", table: "weeklyPlans" },
  { kind: "weeklyOutcome", collection: "weeklyOutcomes", table: "weeklyOutcomes" },
  { kind: "review", collection: "reviews", table: "reviews" },
  { kind: "reminder", collection: "reminders", table: "reminders" },
];

type SyncRecord = SyncableEntity & Record<string, unknown>;
type ConflictInfo = NonNullable<SyncOperation["conflict"]>;
type SyncStatus = { state: "idle" | "syncing" | "offline" | "error"; lastSyncAt: string | null; error: string | null };
const LAST_SUCCESS_PREFIX = "segodnya.sync.last-success:";
function lastSuccessKey(uid: string): string { return `${LAST_SUCCESS_PREFIX}${uid}`; }
let status: SyncStatus = { state: "idle", lastSyncAt: null, error: null };
let unsubscribeCloud: Unsubscribe[] = [];
let retryTimer: number | null = null;
let changeTimer: number | null = null;
let syncing = false;
let syncRequestedUid: string | null = null;
let activeUid: string | null = null;
let scopedUid: string | null = null;
let initialSnapshotReady: Promise<void> | null = null;
let cancelInitialSnapshots: (() => void) | null = null;

function tableOf(spec: CollectionSpec): Table<SyncRecord, string> {
  return database.table(spec.table) as unknown as Table<SyncRecord, string>;
}

function publish(next: Partial<SyncStatus>) {
  status = { ...status, ...next };
  window.dispatchEvent(new CustomEvent("segodnya-sync-status", { detail: status }));
}

function firestoreRequired() {
  if (!firestore) throw new Error("Облачная синхронизация не настроена");
  return firestore;
}

function isSyncRecord(value: unknown): value is SyncRecord {
  if (!value || typeof value !== "object") return false;
  const x = value as Record<string, unknown>;
  return typeof x.id === "string" && typeof x.createdAt === "string" && typeof x.updatedAt === "string" && typeof x.version === "number";
}

async function recordConflict(operation: SyncOperation, local: SyncRecord, remote: SyncRecord, fields: string[]) {
  const conflict: ConflictInfo = { local, remote, fields };
  await database.syncOperations.put({ ...operation, conflict, lastError: `Конфликт полей: ${fields.join(", ")}`, nextRetryAt: null });
}

async function adoptRemote(uid: string, spec: CollectionSpec, remote: SyncRecord) {
  if (remote.userId !== uid) return;
  const table = tableOf(spec);
  const local = await table.get(remote.id);
  if (!local) {
    await table.put(remote);
    window.dispatchEvent(new Event("segodnya-data-changed"));
    return;
  }
  const operation = await database.syncOperations.get(`${spec.kind}:${remote.id}`);
  if (!operation) {
    if (local.userId === uid && local.updatedAt < remote.updatedAt) await table.put(remote);
    return;
  }
  if (sameSyncContent(local, remote)) {
    await database.transaction("rw", [table, database.syncOperations], async () => {
      const latest = await database.syncOperations.get(operation.id);
      if (latest?.payloadVersion !== operation.payloadVersion) return;
      await table.put(remote);
      await database.syncOperations.delete(operation.id);
    });
    window.dispatchEvent(new Event("segodnya-data-changed"));
    return;
  }
  const result = mergeConcurrentRecord(operation.baseSnapshot ?? null, local, remote);
  if (!result.merged) {
    await recordConflict(operation, local, remote, result.conflicts);
    return;
  }
  const merged = result.merged as SyncRecord;
  await database.transaction("rw", [table, database.syncOperations], async () => {
    await table.put(merged);
    const latest = await database.syncOperations.get(operation.id);
    if (latest) await database.syncOperations.put({ ...latest, payloadVersion: merged.version, queuedAt: merged.updatedAt, baseSnapshot: remote, conflict: undefined, lastError: null, retryCount: 0, lastAttemptAt: null, nextRetryAt: null });
  });
  window.dispatchEvent(new Event("segodnya-data-changed"));
}

async function scopeLocalData(uid: string) {
  firestoreRequired();
  const names = [...collections.map((item) => item.table), "syncOperations"];
  await database.transaction("rw", names, async () => {
    for (const spec of collections) {
      const table = tableOf(spec);
      for (const row of await table.toArray()) {
        if (row.userId && row.userId !== uid) throw new Error("На устройстве есть данные другого аккаунта. Выйди из него и экспортируй копию перед сменой аккаунта.");
        if (row.userId === uid && row.deviceId) continue;
        const scoped: SyncRecord = { ...row, userId: uid, deviceId: row.deviceId ?? localDeviceId(), version: row.userId === uid ? row.version : row.version + 1, updatedAt: new Date().toISOString() };
        await table.put(scoped);
        const id = `${spec.kind}:${row.id}`;
        const previous = await database.syncOperations.get(id);
        await database.syncOperations.put({
          id, entityType: spec.kind, entityId: row.id, operation: "CREATE",
          payloadVersion: scoped.version, queuedAt: scoped.updatedAt, retryCount: 0,
          lastError: null, baseSnapshot: previous?.baseSnapshot ?? null,
        });
      }
    }
  });
}

async function uploadPending(uid: string) {
  const db = firestoreRequired();
  const queue = (await database.syncOperations.toArray()).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  for (const queued of queue) {
    if (!syncOperationReady(queued)) continue;
    const spec = collections.find((item) => item.kind === queued.entityType);
    if (!spec) continue;
    const table = tableOf(spec);
    let current = await table.get(queued.entityId);
    if (!current) {
      await database.syncOperations.delete(queued.id);
      continue;
    }
    let pending = queued;
    if (current.userId === null) {
      const scoped: SyncRecord = { ...current, userId: uid, updatedAt: new Date().toISOString(), version: current.version + 1 };
      await database.transaction("rw", [table, database.syncOperations], async () => {
        const latest = await database.syncOperations.get(queued.id);
        if (!latest || latest.payloadVersion !== queued.payloadVersion) return;
        await table.put(scoped);
        pending = { ...latest, payloadVersion: scoped.version, queuedAt: scoped.updatedAt, lastError: null, retryCount: 0, lastAttemptAt: null, nextRetryAt: null };
        await database.syncOperations.put(pending);
      });
      current = await table.get(queued.entityId);
      if (!current || pending.payloadVersion === queued.payloadVersion) continue;
    }
    if (current.userId !== uid) {
      await database.syncOperations.update(queued.id, { lastError: "Операция принадлежит другому аккаунту" });
      continue;
    }
    const ref = doc(db, "users", uid, spec.collection, current.id);
    try {
      const outgoing = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(ref);
        const remote = snapshot.exists() ? { ...snapshot.data(), id: snapshot.id } : null;
        let result: SyncRecord = current;
        if (remote && isSyncRecord(remote)) {
          if (sameSyncContent(current, remote)) return remote;
          const merge = mergeConcurrentRecord(pending.baseSnapshot ?? null, current, remote);
          if (!merge.merged) throw Object.assign(new Error("Конфликт синхронизации"), { syncConflict: { local: current, remote, fields: merge.conflicts } satisfies ConflictInfo });
          result = merge.merged as SyncRecord;
        }
        if (!remote || !sameSyncContent(result, remote)) transaction.set(ref, result as DocumentData);
        return result;
      });
      await database.transaction("rw", [table, database.syncOperations], async () => {
        const latest = await database.syncOperations.get(queued.id);
        const currentLatest = await table.get(queued.entityId);
        if (latest && currentLatest?.version === pending.payloadVersion) {
          await table.put(outgoing);
          await database.syncOperations.delete(queued.id);
        }
      });
    } catch (error) {
      const details = typeof error === "object" && error !== null && "syncConflict" in error ? (error as { syncConflict: ConflictInfo }).syncConflict : null;
      if (details) {
        await database.syncOperations.put({ ...pending, conflict: details, lastError: `Конфликт полей: ${details.fields.join(", ")}`, nextRetryAt: null });
      } else {
        const retryCount = pending.retryCount + 1;
        const attemptedAt = new Date().toISOString();
        await database.syncOperations.update(queued.id, {
          retryCount,
          lastAttemptAt: attemptedAt,
          nextRetryAt: nextSyncRetryAt(retryCount, Date.parse(attemptedAt)),
          lastError: error instanceof Error ? error.message : "Ошибка синхронизации",
        });
      }
    }
  }
}

async function syncNow(uid: string) {
  if (syncing) {
    syncRequestedUid = uid;
    return;
  }
  if (!navigator.onLine) {
    publish({ state: "offline" });
    return;
  }
  syncing = true;
  publish({ state: "syncing", error: null });
  try {
    if (scopedUid !== uid) {
      await scopeLocalData(uid);
      scopedUid = uid;
    }
    if (unsubscribeCloud.length === 0) {
      const initialResolvers: Array<() => void> = [];
      const initialLoads = collections.map((spec) => new Promise<void>((resolveInitial, rejectInitial) => {
        initialResolvers.push(resolveInitial);
        let initialSnapshotStarted = false;
        let initialSnapshotFinished = false;
        const stop = onSnapshot(collection(firestoreRequired(), "users", uid, spec.collection), (snapshot) => {
          const isInitialSnapshot = !initialSnapshotStarted;
          initialSnapshotStarted = true;
          const changes = snapshot.docChanges().filter((change) => change.type !== "removed");
          if (!isInitialSnapshot && changes.length > 0) publish({ state: "syncing", error: null });
          void Promise.all(changes.map(async (change) => {
            const remote = { ...change.doc.data(), id: change.doc.id };
            if (isSyncRecord(remote)) await adoptRemote(uid, spec, remote);
          })).then(async () => {
            if (isInitialSnapshot) {
              initialSnapshotFinished = true;
              resolveInitial();
              return;
            }
            if (activeUid !== uid) return;
            if (syncing) syncRequestedUid = uid;
            else await syncNow(uid);
          }).catch((error: unknown) => {
            if (isInitialSnapshot) {
              initialSnapshotFinished = true;
              rejectInitial(error);
            }
            publish({ state: "error", error: error instanceof Error ? error.message : "Ошибка получения данных" });
          });
        }, (error) => {
          if (!initialSnapshotFinished) {
            initialSnapshotFinished = true;
            rejectInitial(error);
          }
          publish({ state: "error", error: error.message });
          for (const active of unsubscribeCloud) active();
          unsubscribeCloud = [];
          initialSnapshotReady = null;
          cancelInitialSnapshots = null;
          window.setTimeout(() => { if (activeUid === uid) void syncNow(uid); }, 5000);
        });
        unsubscribeCloud.push(stop);
      }));
      initialSnapshotReady = Promise.all(initialLoads).then(() => undefined);
      cancelInitialSnapshots = () => { for (const resolveInitial of initialResolvers) resolveInitial(); };
    }
    if (initialSnapshotReady) {
      const pendingInitial = initialSnapshotReady;
      try {
        await pendingInitial;
      } catch (error) {
        for (const active of unsubscribeCloud) active();
        unsubscribeCloud = [];
        throw error;
      } finally {
        if (initialSnapshotReady === pendingInitial) initialSnapshotReady = null;
        cancelInitialSnapshots = null;
      }
    }
    if (activeUid !== uid) return;
    await uploadPending(uid);
    const failed = (await database.syncOperations.toArray()).filter((operation) => Boolean(operation.lastError)).length;
    const at = new Date().toISOString();
    if (!failed) localStorage.setItem(lastSuccessKey(uid), at);
    const followUpPending = syncRequestedUid === uid;
    publish({ state: failed ? "error" : followUpPending ? "syncing" : "idle", lastSyncAt: failed ? status.lastSyncAt : at, error: failed ? `${failed} операций ожидают проверки` : null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ошибка синхронизации";
    if (activeUid === uid) publish({ state: "error", error: message });
  } finally {
    syncing = false;
    const nextUid = syncRequestedUid;
    syncRequestedUid = null;
    if (nextUid && activeUid === nextUid && navigator.onLine) {
      window.setTimeout(() => { if (activeUid === nextUid) void syncNow(nextUid); }, 0);
    }
  }
}

function stopCloud() {
  cancelInitialSnapshots?.();
  cancelInitialSnapshots = null;
  initialSnapshotReady = null;
  for (const stop of unsubscribeCloud) stop();
  unsubscribeCloud = [];
  activeUid = null;
  scopedUid = null;
  syncRequestedUid = null;
  if (retryTimer !== null) window.clearInterval(retryTimer);
  retryTimer = null;
  if (changeTimer !== null) window.clearTimeout(changeTimer);
  changeTimer = null;
}

export const cloudSyncService = {
  start(): () => void {
    if (!firebaseAuth || !firestore) return () => undefined;
    const unsubscribe = authService.subscribe((user) => {
      stopCloud();
      if (!user) {
        publish({ state: navigator.onLine ? "idle" : "offline", lastSyncAt: null, error: null });
        return;
      }
      publish({ state: navigator.onLine ? "idle" : "offline", lastSyncAt: localStorage.getItem(lastSuccessKey(user.uid)), error: null });
      activeUid = user.uid;
      void syncNow(user.uid);
      retryTimer = window.setInterval(() => { if (activeUid) void syncNow(activeUid); }, 30_000);
    });
    const online = () => { if (activeUid) void syncNow(activeUid); else publish({ state: "idle" }); };
    const offline = () => publish({ state: "offline" });
    const rescope = () => { scopedUid = null; if (activeUid) void syncNow(activeUid); };
    const localChange = () => {
      if (changeTimer !== null) window.clearTimeout(changeTimer);
      changeTimer = window.setTimeout(() => {
        changeTimer = null;
        if (activeUid) void syncNow(activeUid);
      }, 200);
    };
    let disposed = false;
    let removeAppStateListener: (() => void) | null = null;
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/app").then(({ App: NativeApp }) => NativeApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive && activeUid) void syncNow(activeUid);
      })).then((listener) => {
        if (disposed) void listener.remove();
        else removeAppStateListener = () => { void listener.remove(); };
      }).catch(() => undefined);
    }
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    window.addEventListener("segodnya-data-rescope", rescope);
    window.addEventListener("segodnya-data-changed", localChange);
    return () => {
      disposed = true;
      removeAppStateListener?.();
      unsubscribe();
      stopCloud();
      if (retryTimer !== null) window.clearInterval(retryTimer);
      retryTimer = null;
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.removeEventListener("segodnya-data-rescope", rescope);
      window.removeEventListener("segodnya-data-changed", localChange);
    };
  },
  async retry(): Promise<void> {
    if (!firebaseAuth?.currentUser) return;
    await database.syncOperations.toCollection().modify((operation) => {
      if (!operation.conflict) operation.nextRetryAt = null;
    });
    await syncNow(firebaseAuth.currentUser.uid);
  },
  async diagnostics() {
    const queue = await database.syncOperations.toArray();
    const scheduledRetries = queue
      .filter((operation) => !operation.conflict && operation.nextRetryAt)
      .map((operation) => operation.nextRetryAt as string)
      .sort();
    return {
      ...status,
      queueLength: queue.length,
      failedOperations: queue.filter((operation) => Boolean(operation.lastError)).length,
      nextRetryAt: scheduledRetries[0] ?? null,
    };
  },
  async resolveConflict(id: string, choice: "local" | "remote") {
    const operation = await database.syncOperations.get(id);
    const conflict = operation?.conflict;
    if (!operation || !conflict) return;
    const spec = collections.find((item) => item.kind === operation.entityType);
    if (!spec) return;
    const table = tableOf(spec);
    if (choice === "remote") {
      await database.transaction("rw", [table, database.syncOperations], async () => {
        await table.put(conflict.remote as SyncRecord);
        await database.syncOperations.delete(id);
      });
      window.dispatchEvent(new Event("segodnya-data-changed"));
    } else {
      await database.syncOperations.put({ ...operation, operation: "UPDATE", baseSnapshot: conflict.remote, conflict: undefined, lastError: null, retryCount: 0, lastAttemptAt: null, nextRetryAt: null, queuedAt: new Date().toISOString() });
      await this.retry();
    }
  },
};
