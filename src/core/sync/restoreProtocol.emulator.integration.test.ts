import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithCredential, type Auth } from "firebase/auth";
import { connectDatabaseEmulator, get, getDatabase, goOnline, goOffline, ref, set, type Database } from "firebase/database";
import { createVerifiedBackup, inspectBackup } from "../../features/backups/backupFormat";
import { parseOrganizer, wireOrganizer, type OrganizerState } from "../../features/organizer/domain";
import { beginExactRestore, beginRestoreRollback, canWriteAtEpoch, completeExactRestore, fenceEnvelope, type RestoreControl } from "./restoreProtocol";
import { sameRtdbValue } from "./rtdbStateEquality";

const projectId = "demo-segodnya-restore";
const namespace = `${projectId}-default-rtdb`;
const uidPath = (uid: string) => `segodnya/v2/users/${uid}`;
const testSub = `restore-test-google-sub-${Date.now()}`;
const credentialToken = JSON.stringify({ sub: testSub, email: `restore-${Date.now()}@example.test`, email_verified: true });
const config = {
  apiKey: "demo-api-key",
  authDomain: `${projectId}.firebaseapp.com`,
  databaseURL: `https://${namespace}.firebaseio.com`,
  projectId,
  appId: "1:123456789:web:segodnya-restore-protocol-test",
};

type Client = { app: FirebaseApp; auth: Auth; database: Database };
const clients: Client[] = [];

function createClient(name: string): Client {
  const app = initializeApp(config, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const database = getDatabase(app);
  connectDatabaseEmulator(database, "127.0.0.1", 9000);
  const client = { app, auth, database };
  clients.push(client);
  return client;
}

async function login(client: Client): Promise<string> {
  return (await signInWithCredential(client.auth, GoogleAuthProvider.credential(credentialToken))).user.uid;
}

function organizerFixture(label: string): OrganizerState {
  return parseOrganizer({ schemaVersion: 1, entities: [
    { id: `category-${label}`, kind: "category", title: `Category ${label}`, createdAt: 1, updatedAt: 2 },
    { id: `note-${label}`, kind: "note", title: `Note ${label}`, body: `Body ${label}`, createdAt: 1, updatedAt: 3, fieldClocks: { body: { clock: 3, deviceId: "fixture", baseRevision: 1 } } },
    { id: `reminder-${label}`, kind: "reminder", title: `Reminder ${label}`, enabled: true, schedule: { repeat: "once", startDate: "2026-11-20", times: ["08:00"], zone: "UTC", days: [], monthDay: 1, intervalDays: 1 }, createdAt: 1, updatedAt: 4 },
    { id: `event-${label}`, kind: "assignment", organizerFeature: "calendarEvent", calendarEventId: `event-${label}`, title: `Event ${label}`, startDate: "2026-11-20", endDate: "2026-11-20", allDay: true, zone: "UTC", createdAt: 1, updatedAt: 5 },
  ] });
}

function taskFixture(title: string) {
  return { id: "restore-task", title, status: "Не начато", done: false, updatedAt: 50,
    fieldClocks: { title: { clock: 50, deviceId: "fixture", baseRevision: 4 }, done: { clock: 50, deviceId: "fixture", baseRevision: 4 } },
    deletedFields: {}, steps: [{ id: "restore-step", text: "Fixture step", done: false, order: 0 }] };
}

async function readBranches(database: Database, uid: string) {
  const base = uidPath(uid);
  const [state, organizer, notifications, control] = await Promise.all([
    get(ref(database, `${base}/state`)), get(ref(database, `${base}/organizer`)),
    get(ref(database, `${base}/notificationSettings/allEnabled`)), get(ref(database, `${base}/control`)),
  ]);
  return { state: state.val(), organizer: organizer.val(), notifications: notifications.val(), control: control.val() as RestoreControl };
}

async function writeArchivedSnapshot(database: Database, uid: string, archiveJson: string, control: RestoreControl) {
  const archive = (await inspectBackup(archiveJson)).payload;
  const base = uidPath(uid);
  const current = await readBranches(database, uid);
  if (!canWriteAtEpoch(control, { syncEpoch: control.epoch, restoreId: control.restoreId })) throw new Error("Restore epoch does not authorize its own write");
  const stateValue = {
    syncVersion: 2,
    schemaVersion: 9,
    revision: Number(current.state?.revision || 0) + 1,
    deviceId: "restore-protocol-test",
    state: { tasks: archive.state.tasks, tombstones: archive.state.tombstones, ui: archive.state.ui },
  };
  const organizerValue = {
    ...wireOrganizer(archive.organizer, Number(current.organizer?.revision || 0) + 1),
  };
  const values = [
    ["state", stateValue],
    ["organizer", organizerValue],
    ["notificationSettings/allEnabled", { value: archive.notificationSettings?.allEnabled, }],
  ] as const;
  await Promise.all(values.map(([path, value]) => set(ref(database, `${base}/${path}`), fenceEnvelope(value, control))));
}

async function makeArchive(label: string, revision: number) {
  return createVerifiedBackup({
    version: "1.0.10",
    exportedAt: "2026-11-19T12:00:00.000Z",
    tasks: [taskFixture(label)],
    tombstones: { "deleted-before-snapshot": { deletedAt: 45 } },
    theme: "dark",
    organizer: organizerFixture(label),
    notificationEnabled: false,
    stateRevision: revision,
    organizerRevision: revision + 1,
    id: `fixture-${label}`,
  });
}

describe("exact restore fencing protocol (Auth + RTDB Emulator)", () => {
  let uid = "";
  let initiator: Client;
  let staleOffline: Client;
  let verifier: Client;

  beforeAll(async () => {
    initiator = createClient(`restore-initiator-${Date.now()}`);
    staleOffline = createClient(`restore-offline-${Date.now()}`);
    verifier = createClient(`restore-verifier-${Date.now()}`);
    const uids = await Promise.all([login(initiator), login(staleOffline), login(verifier)]);
    uid = uids[0]!;
    expect(uids.every((candidate) => candidate === uid)).toBe(true);
  });

  afterAll(async () => {
    for (const client of clients) await deleteApp(client.app);
  });

  it("restores all branches, rejects a stale offline client, and rolls back a partial restore", async () => {
    const base = uidPath(uid);
    const stateRef = ref(initiator.database, `${base}/state`);
    const organizerRef = ref(initiator.database, `${base}/organizer`);
    const notificationRef = ref(initiator.database, `${base}/notificationSettings/allEnabled`);
    const controlRef = ref(initiator.database, `${base}/control`);

    const preRestoreState = { syncVersion: 2, schemaVersion: 9, revision: 17, deviceId: "seed",
      state: { tasks: [taskFixture("Current before restore")], tombstones: { "current-tombstone": { deletedAt: 12 } }, ui: { theme: "light" } } };
    const preRestoreOrganizer = { ...wireOrganizer(organizerFixture("current"), 23) };
    const preRestoreNotifications = { value: true };
    await set(controlRef, { epoch: 1, status: "active" });
    await Promise.all([
      set(stateRef, { ...preRestoreState, syncEpoch: 1 }),
      set(organizerRef, { ...preRestoreOrganizer, syncEpoch: 1 }),
      set(notificationRef, { ...preRestoreNotifications, syncEpoch: 1 }),
    ]);

    const protective = await createVerifiedBackup({ version: "1.0.10", exportedAt: "2026-11-19T11:00:00.000Z",
      tasks: preRestoreState.state.tasks, tombstones: preRestoreState.state.tombstones, theme: "light",
      organizer: organizerFixture("current"), notificationEnabled: true, stateRevision: 17, organizerRevision: 23, id: "before-restore" });
    expect((await inspectBackup(protective.json)).integrity).toBe("verified");

    const oldCachedState = (await get(ref(staleOffline.database, `${base}/state`))).val();
    const oldCachedOrganizer = (await get(ref(staleOffline.database, `${base}/organizer`))).val();
    goOffline(staleOffline.database);

    const targetArchive = await makeArchive("selected-date", 30);
    const currentControl = (await get(controlRef)).val() as RestoreControl;
    const restoreControl = beginExactRestore(currentControl, "restore-selected-date");
    await set(controlRef, restoreControl);
    await writeArchivedSnapshot(initiator.database, uid, targetArchive.json, restoreControl);
    await set(controlRef, completeExactRestore(restoreControl, "restore-selected-date"));

    const restored = await readBranches(verifier.database, uid);
    expect(restored.control).toEqual({ epoch: 2, status: "active", completedRestoreId: "restore-selected-date" });
    expect(sameRtdbValue(restored.state.state.tasks, targetArchive.payload.state.tasks)).toBe(true);
    expect(restored.state.state.tombstones).toEqual(targetArchive.payload.state.tombstones);
    expect(restored.state.state.ui.theme).toBe("dark");
    expect(restored.state.state.tasks[0].fieldClocks).toEqual(targetArchive.payload.state.tasks[0].fieldClocks);
    expect(restored.organizer.collections.notes[0].body).toBe("Body selected-date");
    expect(restored.notifications).toMatchObject({ value: false, syncEpoch: 2 });

    goOnline(staleOffline.database);
    const staleWrite = set(ref(staleOffline.database, `${base}/state`), oldCachedState);
    await expect(staleWrite).rejects.toThrow();
    await expect(set(ref(staleOffline.database, `${base}/organizer`), oldCachedOrganizer)).rejects.toThrow();
    expect(sameRtdbValue((await readBranches(verifier.database, uid)).state.state.tasks, targetArchive.payload.state.tasks)).toBe(true);

    const fresh = await readBranches(verifier.database, uid);
    const activeState = Object.fromEntries(Object.entries(fresh.state).filter(([key]) => key !== "restoreId"));
    const nextState = { ...activeState, revision: fresh.state.revision + 1, state: { ...fresh.state.state, tasks: [{ ...fresh.state.state.tasks[0], title: "New client write" }] } };
    await set(stateRef, { ...nextState, syncEpoch: 2 });
    expect((await get(stateRef)).val().state.tasks[0].title).toBe("New client write");

    const rollbackSnapshot = await createVerifiedBackup({ version: "1.0.10", exportedAt: "2026-11-19T12:05:00.000Z",
      tasks: nextState.state.tasks, tombstones: nextState.state.tombstones, theme: nextState.state.ui.theme,
      organizer: parseOrganizer(fresh.organizer), notificationEnabled: fresh.notifications.value,
      stateRevision: nextState.revision, organizerRevision: fresh.organizer.revision, id: "rollback-protection" });
    const beforeFailedRestore = (await readBranches(initiator.database, uid)).control;
    const failedRestore = beginExactRestore(beforeFailedRestore, "restore-will-fail");
    await set(controlRef, failedRestore);
    await set(stateRef, fenceEnvelope({ ...preRestoreState, state: { ...preRestoreState.state, tasks: [taskFixture("Partial write") ] } }, failedRestore));
    // Simulate a failure after one branch has been replaced. Rollback advances the epoch again.
    const rollback = beginRestoreRollback((await get(controlRef)).val() as RestoreControl, "rollback-restore-will-fail");
    await set(controlRef, rollback);
    await writeArchivedSnapshot(initiator.database, uid, rollbackSnapshot.json, rollback);
    await set(controlRef, completeExactRestore(rollback, "rollback-restore-will-fail"));

    const afterRollback = await readBranches(verifier.database, uid);
    expect(afterRollback.control.epoch).toBe(4);
    expect(afterRollback.control.status).toBe("active");
    expect(sameRtdbValue(afterRollback.state.state.tasks, rollbackSnapshot.payload.state.tasks)).toBe(true);
    expect(afterRollback.organizer.collections.notes[0].body).toBe("Body selected-date");
    expect(afterRollback.notifications.value).toBe(false);
    await expect(set(stateRef, oldCachedState)).rejects.toThrow();
  });
});
