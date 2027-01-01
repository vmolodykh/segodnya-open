import { createVerifiedBackup, inspectBackup, sha256Hex } from "./backupFormat";
import { backupContentHash, type CloudBackupSnapshot } from "./service";

export type BackupDirectory = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  values(): AsyncIterableIterator<FileSystemHandle>;
};

export function openBackupDirectory(): Promise<BackupDirectory> {
  const browser = window as Window & {
    showDirectoryPicker?(options: { mode: "readwrite" }): Promise<BackupDirectory>;
  };
  if (!browser.showDirectoryPicker) throw new Error("Браузер не поддерживает выбор папки. Используйте скачивание архива.");
  return browser.showDirectoryPicker({ mode: "readwrite" });
}

export async function backupDirectory(profile: string, value?: BackupDirectory): Promise<BackupDirectory | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("segodnya-local-backups", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("directories");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<BackupDirectory | undefined>((resolve, reject) => {
      const transaction = db.transaction("directories", value ? "readwrite" : "readonly");
      const store = transaction.objectStore("directories");
      const request = value ? store.put(value, profile) : store.get(profile);
      transaction.oncomplete = () => resolve(value || request.result as BackupDirectory | undefined);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function writeDirectoryBackup(options: {
  directory: BackupDirectory;
  snapshot: CloudBackupSnapshot;
  profile: string;
  maxCopies: number;
  assertOwner(): void;
}) {
  const { directory, snapshot, profile, assertOwner } = options;
  const profileHash = await sha256Hex(profile);
  const prefix = "segodnya-" + profileHash.slice(0, 24) + "-";
  const legacyPrefix = "segodnya-" + profileHash + "-";
  if (!navigator.locks) throw new Error("Для автоматической записи в папку нужен браузер с поддержкой блокировок.");
  return navigator.locks.request("segodnya-folder:" + legacyPrefix, async () => {
    assertOwner();
    if (await directory.queryPermission({ mode: "readwrite" }) !== "granted") throw new Error("Выберите папку заново, чтобы разрешить запись.");
    const archive = await createVerifiedBackup(snapshot);
    const content = await backupContentHash(archive.payload);
    const verified: { name: string; date: string; content: string; sha256: string | undefined }[] = [];
    for await (const item of directory.values()) {
      if (item.kind !== "file" || !(item.name.startsWith(prefix) || item.name.startsWith(legacyPrefix)) || !item.name.endsWith(".json")) continue;
      const json = await (await (item as FileSystemFileHandle).getFile()).text();
      const check = await inspectBackup(json).catch(() => null);
      if (check?.integrity === "verified" && [prefix, legacyPrefix].some((owner) => item.name === owner + check.payload.backup?.id + ".json")) verified.push({
        name: item.name, date: check.payload.exportedAt, content: await backupContentHash(check.payload), sha256: check.payload.integrity?.sha256,
      });
    }
    const duplicate = verified.find((entry) => entry.content === content);
    if (duplicate) return { ...duplicate, count: verified.length, created: false };
    const name = prefix + archive.payload.backup?.id + ".json";
    assertOwner();
    const file = await directory.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    try { await writer.write(archive.json); assertOwner(); await writer.close(); }
    catch (error) { await writer.abort().catch(() => undefined); throw error; }
    const actual = await (await file.getFile()).text();
    const roundTrip = await inspectBackup(actual);
    if (actual !== archive.json || roundTrip.integrity !== "verified") throw new Error("Проверка записанного файла не пройдена.");
    const limit = Math.min(100, Math.max(1, Math.trunc(options.maxCopies) || 1));
    verified.sort((a, b) => b.date.localeCompare(a.date));
    let count = verified.length + 1;
    for (const old of verified.slice(limit - 1)) {
      assertOwner();
      // Leave a changed file alone even if it originally belonged to this profile.
      const previous = await directory.getFileHandle(old.name);
      const check = await inspectBackup(await (await previous.getFile()).text()).catch(() => null);
      if (check?.integrity !== "verified" || check.payload.integrity?.sha256 !== old.sha256) continue;
      assertOwner();
      await directory.removeEntry(old.name);
      count--;
    }
    return { name, date: roundTrip.payload.exportedAt, content, count, created: true };
  });
}
