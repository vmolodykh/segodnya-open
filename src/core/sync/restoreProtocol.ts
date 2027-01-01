export type RestoreControl = {
  epoch: number;
  status: "active" | "restoring";
  restoreId?: string;
  completedRestoreId?: string;
  rollbackOf?: string;
};

export type FencedEnvelope<T extends Record<string, unknown>> = T & {
  syncEpoch: number;
  restoreId?: string;
};

export function beginExactRestore(control: RestoreControl, restoreId: string): RestoreControl {
  if (control.status !== "active") throw new Error("Восстановление уже выполняется");
  if (!restoreId.trim()) throw new Error("Нужен идентификатор операции восстановления");
  return { epoch: control.epoch + 1, status: "restoring", restoreId };
}

export function completeExactRestore(control: RestoreControl, restoreId: string): RestoreControl {
  if (control.status !== "restoring" || control.restoreId !== restoreId) throw new Error("Идентификатор восстановления не совпадает");
  return { epoch: control.epoch, status: "active", completedRestoreId: restoreId };
}

export function beginRestoreRollback(control: RestoreControl, rollbackId: string): RestoreControl {
  if (control.status !== "restoring" || !control.restoreId) throw new Error("Нет незавершённого восстановления для отката");
  if (!rollbackId.trim()) throw new Error("Нужен идентификатор отката");
  return { epoch: control.epoch + 1, status: "restoring", restoreId: rollbackId, rollbackOf: control.restoreId };
}

export function canWriteAtEpoch(control: RestoreControl, envelope: { syncEpoch: number; restoreId?: string }): boolean {
  if (!Number.isSafeInteger(envelope.syncEpoch) || envelope.syncEpoch !== control.epoch) return false;
  if (control.status === "active") return !envelope.restoreId;
  return !!control.restoreId && envelope.restoreId === control.restoreId;
}

export function fenceEnvelope<T extends Record<string, unknown>>(value: T, control: RestoreControl): FencedEnvelope<T> {
  if (control.status !== "restoring" || !control.restoreId) throw new Error("Операция записи восстановления не активна");
  return { ...value, syncEpoch: control.epoch, restoreId: control.restoreId };
}
