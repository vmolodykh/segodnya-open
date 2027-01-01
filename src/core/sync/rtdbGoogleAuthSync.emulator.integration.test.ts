import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sameRtdbValue } from './rtdbStateEquality';
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signOut,
  type Auth,
} from "firebase/auth";
import {
  connectDatabaseEmulator,
  get,
  getDatabase,
  goOnline,
  goOffline,
  ref,
  runTransaction,
  type Database,
} from "firebase/database";
import {
  mergeTaskCollections,
  stampChangedTaskFields,
  taskForExplicitRestore,
  type SyncTask,
} from "./rtdbTaskMerge";

const projectId = "demo-segodnya-sync";
const databaseNamespace = `${projectId}-default-rtdb`;
const config = {
  apiKey: "demo-api-key",
  authDomain: `${projectId}.firebaseapp.com`,
  databaseURL: `https://${databaseNamespace}.firebaseio.com`,
  projectId,
  appId: "1:123456789:web:segodnya-rtdb-auth-test",
};
const googleToken = JSON.stringify({
  sub: `segodnya-rtdb-google-test-user-${Date.now()}`,
  email: `rtdb-google-test-${Date.now()}@example.test`,
  email_verified: true,
});
const statePath = (uid: string) => `segodnya/v2/users/${uid}/state`;

type SyncEnvelope = {
  syncVersion: 2;
  schemaVersion: 9;
  revision: number;
  deviceId: string;
  state: { tasks: SyncTask[]; tombstones: Record<string, number> };
};

let apps: FirebaseApp[] = [];
let authA: Auth;
let authB: Auth;
let authOther: Auth;
let databaseA: Database;
let databaseB: Database;
let databaseOther: Database;

function createClient(name: string) {
  const app = initializeApp(config, name);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const database = getDatabase(app);
  connectDatabaseEmulator(database, "127.0.0.1", 9000);
  return { auth, database };
}

async function writeMerged(
  database: Database,
  uid: string,
  deviceId: string,
  localTasks: SyncTask[],
  localTombstones: Record<string, number>,
) {
  const stateRef = ref(database, statePath(uid));
  const result = await runTransaction(stateRef, (raw) => {
    const current = (raw ?? {}) as Partial<SyncEnvelope>;
    const remote = current.state ?? { tasks: [], tombstones: {} };
    const merged = mergeTaskCollections(
      localTasks,
      localTombstones,
      remote.tasks ?? [],
      remote.tombstones ?? {},
      deviceId,
      current.deviceId ?? "cloud",
    );
    return {
      syncVersion: 2,
      schemaVersion: 9,
      revision: Number(current.revision ?? 0) + 1,
      deviceId,
      state: { tasks: merged.tasks, tombstones: merged.tombstones },
    } satisfies SyncEnvelope;
  }, { applyLocally: false });
  if (!result.committed) throw new Error("RTDB Sync v2 transaction was not committed");
  return result.snapshot.val() as SyncEnvelope;
}

describe("Google Auth + RTDB Sync v2 across two clients (Emulators)", () => {
  it('does not commit empty merge metadata after RTDB strips the empty object', async () => {
    const session = await signInWithCredential(authA, GoogleAuthProvider.credential(JSON.stringify({ sub: `wire-regression-${Date.now()}`, email: `wire-${Date.now()}@example.test`, email_verified: true })));
    const uid = session.user.uid;
    const tasks = stampChangedTaskFields([], [{ id: 'wire-regression', title: 'Synthetic wire task', updatedAt: 100 }], 'wire-a', 0, 100).tasks;
    const seeded = await writeMerged(databaseA, uid, 'wire-a', tasks, {});
    const target = ref(databaseA, statePath(uid));
    const saved = (await get(target)).val() as SyncEnvelope;
    expect(saved.state.tasks[0].deletedFields).toBeUndefined();
    const merged = mergeTaskCollections(saved.state.tasks, {}, saved.state.tasks, {}, 'wire-a', 'wire-b');
    expect(merged.tasks[0].deletedFields).toEqual({});
    expect(JSON.stringify(merged.tasks)).not.toBe(JSON.stringify(saved.state.tasks));
    expect(sameRtdbValue(merged.tasks, saved.state.tasks)).toBe(true);
    const result = await runTransaction(target, raw => {
      const remote = raw?.state || {};
      const next = mergeTaskCollections(merged.tasks, {}, remote.tasks || [], remote.tombstones || {}, 'wire-a', raw?.deviceId || 'cloud');
      if (sameRtdbValue(next.tasks, remote.tasks || [])) return;
      return { ...seeded, revision: Number(raw?.revision || 0) + 1, state: { tasks: next.tasks, tombstones: next.tombstones } };
    }, { applyLocally: false });
    expect(result.committed).toBe(false);
    const after = (await get(target)).val() as SyncEnvelope;
    expect(after.revision).toBe(seeded.revision);
    expect(after.state.tasks[0].title).toBe('Synthetic wire task');
  });
  beforeAll(() => {
    const a = createClient("segodnya-rtdb-google-a");
    const b = createClient("segodnya-rtdb-google-b");
    const other = createClient("segodnya-rtdb-google-other");
    authA = a.auth;
    databaseA = a.database;
    authB = b.auth;
    databaseB = b.database;
    authOther = other.auth;
    databaseOther = other.database;
  });

  afterAll(async () => {
    goOnline(databaseA);
    goOnline(databaseB);
    goOnline(databaseOther);
    await Promise.all(apps.map((app) => deleteApp(app)));
  });

  it("exchanges Google credentials, syncs offline edits, delete/restore, and isolates other accounts", async () => {
    const credential = GoogleAuthProvider.credential(googleToken);
    const userA = await signInWithCredential(authA, credential);
    const userB = await signInWithCredential(authB, credential);
    expect(userB.user.uid).toBe(userA.user.uid);
    const uid = userA.user.uid;

    const seed: SyncTask = { id: "cross-device-task", title: "Подготовить встречу", status: "Не начато", done: false, updatedAt: 100 };
    const initial = stampChangedTaskFields([], [seed], "computer", 0, 100).tasks;
    await writeMerged(databaseA, uid, "computer", initial, {});
    const cachedOnPhone = (await get(ref(databaseB, statePath(uid)))).val() as SyncEnvelope;
    expect(cachedOnPhone.state.tasks[0]?.title).toBe("Подготовить встречу");

    const offlinePhoneEdit = stampChangedTaskFields(
      cachedOnPhone.state.tasks,
      [{ ...cachedOnPhone.state.tasks[0]!, done: true, status: "Готово" }],
      "phone",
      cachedOnPhone.revision,
      120,
    ).tasks;
    goOffline(databaseB);
    const computerEdit = stampChangedTaskFields(
      initial,
      [{ ...initial[0]!, title: "Подготовить важную встречу" }],
      "computer",
      1,
      110,
    ).tasks;
    await writeMerged(databaseA, uid, "computer", computerEdit, {});
    goOnline(databaseB);
    const afterReconnect = await writeMerged(databaseB, uid, "phone", offlinePhoneEdit, {});
    expect(afterReconnect.state.tasks[0]).toMatchObject({
      title: "Подготовить важную встречу",
      done: true,
      status: "Готово",
    });
    const computerSeesPhoneEdit = (await get(ref(databaseA, statePath(uid)))).val() as SyncEnvelope;
    expect(computerSeesPhoneEdit.state.tasks[0]).toMatchObject({ done: true, title: "Подготовить важную встречу" });

    const deleted = mergeTaskCollections(computerSeesPhoneEdit.state.tasks, { [seed.id]: 150 }, [], {});
    const afterDelete = await writeMerged(databaseA, uid, "computer", deleted.tasks, deleted.tombstones);
    expect(afterDelete.state.tasks ?? []).toEqual([]);
    expect(afterDelete.state.tombstones?.[seed.id]).toBe(150);

    const restoredTask = taskForExplicitRestore(computerSeesPhoneEdit.state.tasks[0]!, "computer", afterDelete.revision, 151);
    const restored = mergeTaskCollections([restoredTask], {}, afterDelete.state.tasks ?? [], afterDelete.state.tombstones ?? {}, "computer", "cloud");
    const afterRestore = await writeMerged(databaseB, uid, "phone", restored.tasks, restored.tombstones);
    expect(afterRestore.state.tasks[0]?.id).toBe(seed.id);
    expect(afterRestore.state.tombstones ?? {}).toEqual({});

    await signOut(authA);
    const signedInAgain = await signInWithCredential(authA, GoogleAuthProvider.credential(googleToken));
    expect(signedInAgain.user.uid).toBe(uid);

    const otherCredential = GoogleAuthProvider.credential(JSON.stringify({
      sub: "segodnya-rtdb-other-google-test-user",
      email: "other-rtdb-test@example.test",
      email_verified: true,
    }));
    await signInWithCredential(authOther, otherCredential);
    await expect(get(ref(databaseOther, statePath(uid)))).rejects.toThrow();
  });
});
