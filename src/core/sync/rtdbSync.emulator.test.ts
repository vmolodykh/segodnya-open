import { describe, expect, it } from "vitest";
import { mergeTaskCollections, stampChangedTaskFields, type SyncTask } from "./rtdbTaskMerge";

const projectId = "demo-segodnya-sync";
const authUrl = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1";
const databaseUrl = `http://127.0.0.1:9000`;
const databaseNamespace = `${projectId}-default-rtdb`;
const stateUrl = (uid: string, token: string) => `${databaseUrl}/segodnya/v2/users/${uid}/state.json?ns=${databaseNamespace}&auth=${encodeURIComponent(token)}`;
type EmulatorUser = { localId: string; idToken: string };
type DbSnapshot = { value: any; etag: string };

async function authRequest(action: "signUp" | "signInWithPassword", email: string, password: string): Promise<EmulatorUser> {
  const response = await fetch(`${authUrl}/accounts:${action}?key=demo-api-key`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  if (!response.ok) throw new Error(`Auth emulator ${action} failed: ${response.status} ${await response.text()}`);
  return await response.json() as EmulatorUser;
}

async function readState(uid: string, token: string): Promise<DbSnapshot> {
  const response = await fetch(stateUrl(uid, token), {
    headers: { "X-Firebase-ETag": "true" },
  });
  if (!response.ok) throw new Error(`RTDB emulator read failed: ${response.status} ${await response.text()}`);
  return { value: await response.json(), etag: response.headers.get("etag") || "null_etag" };
}

async function conditionalWrite(uid: string, token: string, etag: string, value: unknown): Promise<Response> {
  return fetch(stateUrl(uid, token), {
    method: "PUT",
    headers: { "content-type": "application/json", "if-match": etag },
    body: JSON.stringify(value),
  });
}

async function transact(uid: string, token: string, update: (current: any) => any): Promise<any> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const snapshot = await readState(uid, token);
    const response = await conditionalWrite(uid, token, snapshot.etag, update(snapshot.value));
    if (response.status === 412) continue;
    if (!response.ok) throw new Error(`RTDB emulator transaction failed: ${response.status} ${await response.text()}`);
    return await response.json();
  }
  throw new Error("RTDB emulator transaction exceeded its retry limit");
}

describe("RTDB Sync v2 using Auth and Database emulators", () => {
  const email = `sync-${Date.now()}@example.test`;
  const password = "Test-only-pass-9831";
  let deviceA: EmulatorUser;
  let deviceB: EmulatorUser;
  let uid = "";

  it("authenticates two devices as the same test uid and merges offline edits", async () => {
    deviceA = await authRequest("signUp", email, password);
    deviceB = await authRequest("signInWithPassword", email, password);
    uid = deviceA.localId;
    expect(deviceB.localId).toBe(uid);

    const seed: SyncTask = { id: "task-a", title: "Исходная задача", status: "Не начато", done: false, updatedAt: 100 };
    const initial = stampChangedTaskFields([], [seed], "device-a", 0, 100).tasks[0];
    const initialResponse = await fetch(stateUrl(uid, deviceA.idToken), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ syncVersion: 2, schemaVersion: 9, revision: 1, deviceId: "device-a", state: { tasks: [initial], tombstones: {} } }),
    });
    expect(initialResponse.ok).toBe(true);

    const baseB = (await readState(uid, deviceB.idToken)).value.state.tasks[0] as SyncTask;
    const editA = stampChangedTaskFields([initial], [{ ...initial, title: "Новый заголовок" }], "device-a", 1, 110).tasks;
    const editB = stampChangedTaskFields([baseB], [{ ...baseB, done: true, status: "Готово" }], "device-b", 1, 111).tasks;

    await transact(uid, deviceA.idToken, (current) => {
      const merged = mergeTaskCollections(editA, {}, current?.state?.tasks || [], current?.state?.tombstones || {}, "device-a", current?.deviceId || "cloud");
      return { ...current, syncVersion: 2, revision: Number(current?.revision || 0) + 1, deviceId: "device-a", state: { tasks: merged.tasks, tombstones: merged.tombstones } };
    });
    await transact(uid, deviceB.idToken, (current) => {
      const merged = mergeTaskCollections(editB, {}, current?.state?.tasks || [], current?.state?.tombstones || {}, "device-b", current?.deviceId || "cloud");
      return { ...current, syncVersion: 2, revision: Number(current?.revision || 0) + 1, deviceId: "device-b", state: { tasks: merged.tasks, tombstones: merged.tombstones } };
    });

    const final = (await readState(uid, deviceA.idToken)).value.state.tasks[0] as SyncTask;
    expect(final).toMatchObject({ title: "Новый заголовок", done: true, status: "Готово" });
    expect((await readState(uid, deviceB.idToken)).value.revision).toBe(3);
  });

  it("denies reads and writes across account uid boundaries", async () => {
    const other = await authRequest("signUp", `other-${Date.now()}@example.test`, password);
    const read = await fetch(stateUrl(uid, other.idToken));
    expect(read.ok).toBe(false);
    const write = await fetch(stateUrl(uid, other.idToken), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ injected: true }),
    });
    expect(write.ok).toBe(false);
  });
});
