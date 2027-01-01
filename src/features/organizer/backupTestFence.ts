import { Capacitor } from "@capacitor/core";

type BackupTestFence = { invalidate(): boolean };

export function invalidateBackupTestSnapshot(): void {
  const native = globalThis as typeof globalThis & { SegodnyaBackupTestFence?: BackupTestFence; SegodnyaBackupFence?: BackupTestFence };
  const fences = [native.SegodnyaBackupFence, native.SegodnyaBackupTestFence].filter(fence => fence !== undefined);
  if (!fences.length && (import.meta.env.MODE !== "android-backup-test" || !Capacitor.isNativePlatform())) return;
  if (!fences.length || fences.some(fence => !fence.invalidate())) throw new Error("Не удалось защитить снимок перед записью");
  globalThis.dispatchEvent(new Event("segodnya-backup-fixture-invalidated"));
}
