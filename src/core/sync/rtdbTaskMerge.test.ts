import { describe, expect, it } from "vitest";
import {
  mergeTaskCollections,
  nextTaskClock,
  scopedStorageKey,
  stampChangedTaskFields,
  taskForExplicitRestore,
  type SyncTask,
} from "./rtdbTaskMerge";

const baseTask = (): SyncTask => ({
  id: "task-1",
  title: "Письмо",
  status: "Не начато",
  note: "Исходная заметка",
  updatedAt: 100,
  fieldClocks: {
    title: { clock: 100, deviceId: "seed", baseRevision: 1 },
    status: { clock: 100, deviceId: "seed", baseRevision: 1 },
    note: { clock: 100, deviceId: "seed", baseRevision: 1 },
  },
});

describe("RTDB Sync v2 task merge", () => {
  it("preserves edits to different fields made offline on two devices", () => {
    const seed = baseTask();
    const local = stampChangedTaskFields([seed], [{ ...seed, title: "Позвонить" }], "phone", 4, 110).tasks;
    const remote = stampChangedTaskFields([seed], [{ ...seed, status: "В процессе" }], "web", 4, 111).tasks;

    const result = mergeTaskCollections(local, {}, remote, {}, "phone", "web");

    expect(result.tasks[0]).toMatchObject({ title: "Позвонить", status: "В процессе", note: "Исходная заметка" });
    expect(result.conflicts).toEqual([]);
  });

  it("reports same-field concurrent edits and picks a stable winner", () => {
    const seed = baseTask();
    const local = stampChangedTaskFields([seed], [{ ...seed, title: "Вариант A" }], "device-a", 8, 200).tasks;
    const remote = stampChangedTaskFields([seed], [{ ...seed, title: "Вариант B" }], "device-b", 8, 200).tasks;

    const forward = mergeTaskCollections(local, {}, remote, {}, "device-a", "device-b");
    const reverse = mergeTaskCollections(remote, {}, local, {}, "device-b", "device-a");

    expect(forward.tasks[0].title).toBe("Вариант B");
    expect(reverse.tasks[0].title).toBe("Вариант B");
    expect(forward.conflicts).toHaveLength(1);
    expect(forward.conflicts[0]).toMatchObject({ field: "title", localValue: "Вариант A", remoteValue: "Вариант B" });
  });

  it("lets deletion win over old edits, but keeps a later explicit restore", () => {
    const seed = baseTask();
    const deleted = mergeTaskCollections([seed], { "task-1": 120 }, [], {});
    expect(deleted.tasks).toEqual([]);
    expect(deleted.tombstones["task-1"]).toBe(120);

    const restored = taskForExplicitRestore(seed, "phone", 9, nextTaskClock(121, 120, seed));
    const mergedRestore = mergeTaskCollections([restored], {}, [], { "task-1": 120 }, "phone", "cloud");
    expect(mergedRestore.tasks[0].title).toBe("Письмо");
    expect(mergedRestore.tombstones).toEqual({});
  });

  it("propagates a field removal instead of resurrecting it from a stale device", () => {
    const seed = { ...baseTask(), note: "Удалить" };
    const edited: SyncTask & { note?: string } = { ...seed };
    delete edited.note;
    const removed = stampChangedTaskFields([seed], [edited], "phone", 2, 150).tasks;
    const stale = { ...seed, note: "Удалить" };
    const result = mergeTaskCollections(removed, {}, [stale], {}, "phone", "web");
    expect(result.tasks[0]).not.toHaveProperty("note");
  });

  it("uses separate local storage keys for guest and each account", () => {
    const guest = scopedStorageKey("segodnya_app_v0_7", null);
    const alice = scopedStorageKey("segodnya_app_v0_7", "uid/alice");
    const bob = scopedStorageKey("segodnya_app_v0_7", "uid/bob");
    expect(new Set([guest, alice, bob]).size).toBe(3);
    expect(alice).toContain("uid%2Falice");
  });
});
