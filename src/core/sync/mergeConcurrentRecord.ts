const metadataKeys = new Set(["id", "userId", "deviceId", "createdAt", "updatedAt", "version"]);

function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => equal(item, right[index]));
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)]);
  return [...keys].every((key) => equal(leftRecord[key], rightRecord[key]));
}

export function sameSyncContent(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const stripMetadata = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([key]) => !metadataKeys.has(key)));
  return equal(stripMetadata(left), stripMetadata(right));
}

export function mergeConcurrentRecord(
  base: Record<string, unknown> | null,
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
): { merged: Record<string, unknown> | null; conflicts: string[] } {
  const merged = { ...remote };
  const conflicts: string[] = [];
  const keys = new Set([...Object.keys(base ?? {}), ...Object.keys(local), ...Object.keys(remote)]);
  for (const key of keys) {
    if (metadataKeys.has(key)) continue;
    const previous = base?.[key];
    const localValue = local[key];
    const remoteValue = remote[key];
    const localChanged = !equal(localValue, previous);
    const remoteChanged = !equal(remoteValue, previous);
    if (localChanged && remoteChanged && !equal(localValue, remoteValue)) {
      conflicts.push(key);
    } else if (localChanged) {
      if (localValue === undefined) delete merged[key];
      else merged[key] = localValue;
    }
  }
  if (conflicts.length) return { merged: null, conflicts };
  return {
    merged: {
      ...merged,
      id: local.id,
      userId: remote.userId ?? local.userId,
      deviceId: local.deviceId ?? remote.deviceId,
      createdAt: local.createdAt ?? remote.createdAt,
      updatedAt: new Date().toISOString(),
      version: Math.max(Number(local.version) || 0, Number(remote.version) || 0) + 1,
    },
    conflicts: [],
  };
}
