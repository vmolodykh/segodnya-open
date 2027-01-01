import type { Table } from "dexie";
import { database } from "../database/database";
import type { EntityKind, SyncableEntity } from "../domain/entity";
import { localDeviceId } from "./deviceIdentity";
import { queueSyncOperation } from "./syncOperation";

export async function persistSyncable<T extends SyncableEntity>(table: Table<T, string>, kind: EntityKind, entity: T, operation: "CREATE" | "UPDATE" | "DELETE" = "UPDATE"): Promise<T> {
  const local = { ...entity, deviceId: entity.deviceId ?? localDeviceId() } as T;
  await database.transaction("rw", [table, database.syncOperations], async () => {
    const previous = await table.get(entity.id);
    await table.put(local);
    await queueSyncOperation(local, kind, operation, previous ? { ...previous } : null);
  });
  if (typeof window !== "undefined") window.dispatchEvent(new Event("segodnya-data-changed"));
  return local;
}
