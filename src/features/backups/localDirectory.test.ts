import { afterEach, expect, it, vi } from "vitest";
import { writeDirectoryBackup, type BackupDirectory } from "./localDirectory";
import type { CloudBackupSnapshot } from "./service";

afterEach(() => vi.unstubAllGlobals());

it("verifies a round trip, deduplicates and preserves unrelated files at rotation", async () => {
  const files = new Map<string, string>([["personal.json", "untouched"]]);
  function handle(name: string) {
    return {
      name, kind: "file",
      getFile: async () => ({ text: async () => files.get(name) }),
      createWritable: async () => {
        let content = "";
        return { write: async (data: string) => { content = data; }, close: async () => { files.set(name, content); }, abort: async () => {} };
      },
    };
  }
  const directory = {
    queryPermission: async () => "granted",
    getFileHandle: async (name: string) => handle(name),
    async *values() { for (const name of files.keys()) yield handle(name); },
    removeEntry: async (name: string) => { files.delete(name); },
  } as unknown as BackupDirectory;
  vi.stubGlobal("navigator", { locks: { request: async (_name: string, operation: () => Promise<unknown>) => operation() } });
  const snapshot: CloudBackupSnapshot = {
    version: "1.0.21", tasks: [], tombstones: {}, theme: "light",
    organizer: { schemaVersion: 1, entities: [], revision: 0 }, stateRevision: 0, organizerRevision: 0, notificationEnabled: true,
  };
  const options = { directory, snapshot, profile: "test-profile", maxCopies: 1, assertOwner() {} };
  const first = await writeDirectoryBackup(options);
  expect(first.created).toBe(true);
  expect((await writeDirectoryBackup(options)).created).toBe(false);
  const next = await writeDirectoryBackup({ ...options, snapshot: { ...snapshot, notificationEnabled: false } });
  expect(next.created).toBe(true);
  expect([...files.keys()]).toEqual(["personal.json", next.name]);
});
