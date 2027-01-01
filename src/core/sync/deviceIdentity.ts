const STORAGE_KEY = "segodnya.device.id";
let memoryId: string | null = null;

/** Stable, non-secret identity for attributing local changes to this app installation. */
export function localDeviceId(): string {
  if (memoryId) return memoryId;
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved) {
      memoryId = saved;
      return saved;
    }
  } catch {
    // Storage can be unavailable in restricted browser contexts; keep this session usable.
  }
  memoryId = globalThis.crypto?.randomUUID?.() ?? `device-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, memoryId);
  } catch {
    // In-memory identity remains stable for this running app session.
  }
  return memoryId;
}
