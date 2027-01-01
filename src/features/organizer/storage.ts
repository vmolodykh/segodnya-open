import { invalidateBackupTestSnapshot } from "./backupTestFence";
import Dexie, { type Table } from "dexie";

type StoredValue = { key: string; value: string };
class OrganizerDatabase extends Dexie {
  values!: Table<StoredValue, string>;
  constructor(name: string) { super(name); this.version(1).stores({ values: "&key" }); }
}

/** Synchronous read mirror, ordered IndexedDB commits. Call flush before claiming durable save. */
export class OrganizerStorage {
  private database: OrganizerDatabase;
  private mirror = new Map<string, string>();
  private pending: Promise<void> = Promise.resolve();
  private failures = new Map<string, unknown>();
  private constructor(name: string) { this.database = new OrganizerDatabase(name); }
  static async open(name = "segodnya-organizer-v1", migrationStorage: Storage = localStorage) {
    const storage = new OrganizerStorage(name);
    await storage.database.open();
    const previous = await storage.database.values.toArray();
    for (const row of previous) storage.mirror.set(row.key, row.value);
    // Keep the original localStorage records as a reversible migration backup.
    const migrate: StoredValue[] = [];
    for (let index = 0; index < migrationStorage.length; index++) {
      const key = migrationStorage.key(index);
      if (key?.startsWith("segodnya_organizer_v1:") && !storage.mirror.has(key)) {
        const value = migrationStorage.getItem(key); if (value !== null) { migrate.push({ key, value }); storage.mirror.set(key, value); }
      }
    }
    if (migrate.length) {
      invalidateBackupTestSnapshot();
      await storage.database.values.bulkPut(migrate);
    }
    return storage;
  }
  getItem(key: string): string | null { return this.mirror.get(key) ?? null; }
  setItem(key: string, value: string): void {
    if (this.mirror.get(key) !== value) invalidateBackupTestSnapshot();
    this.mirror.set(key, value);
    this.pending = this.pending.catch(() => undefined).then(async () => {
      try { await this.database.values.put({ key, value }); this.failures.delete(key); }
      catch (error) { this.failures.set(key, error); throw error; }
    });
  }
  flush(): Promise<void> { return this.pending.then(() => { if (this.failures.size) throw new Error("Не удалось записать данные в IndexedDB"); }); }
  async readCommitted(key: string) { return (await this.database.values.get(key))?.value ?? null; }
  async close() { await this.flush(); this.database.close(); }
}
