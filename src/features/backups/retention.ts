import type { BackupCounts } from "./backupFormat";

export const MAX_DAILY_BACKUP_ATTEMPTS = 8;

export function isVerifiedBackupOverdue(automatic: boolean, lastVerifiedAt: string | null, now = Date.now()): boolean {
  return automatic && lastVerifiedAt !== null && now - Date.parse(lastVerifiedAt) > 48 * 60 * 60 * 1000;
}

export type BackupRecord = {
  id: string;
  createdAt: string;
  verified: boolean;
  counts: BackupCounts;
  sha256: string;
};

export type RetentionDecision = {
  keepIds: string[];
  deleteIds: string[];
  cleanupAllowed: boolean;
  reason?: "unverified-archive" | "suspicious-data-drop";
};

function parseDate(value: string): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Некорректная дата архива");
  return date;
}

function totalUserRecords(counts: BackupCounts): number {
  return counts.tasks + counts.taskSteps + counts.taskSubsteps + counts.organizerEntities;
}

function dayKey(value: string): string { return parseDate(value).toISOString().slice(0, 10); }

function weekKey(value: string): string {
  const date = parseDate(value);
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((utc.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function monthKey(value: string): string { return parseDate(value).toISOString().slice(0, 7); }

export function decideRetention(
  records: BackupRecord[],
  currentCounts: BackupCounts,
  options: { daily?: number; weekly?: number; monthly?: number } = {},
): RetentionDecision {
  const ordered = [...records].sort((left, right) => parseDate(right.createdAt).getTime() - parseDate(left.createdAt).getTime());
  if (ordered.some((record) => !record.verified)) {
    return { keepIds: ordered.map((record) => record.id), deleteIds: [], cleanupAllowed: false, reason: "unverified-archive" };
  }
  const previous = ordered[0];
  const oldTotal = previous ? totalUserRecords(previous.counts) : 0;
  const newTotal = totalUserRecords(currentCounts);
  if (oldTotal >= 10 && newTotal < oldTotal * 0.5) {
    return { keepIds: ordered.map((record) => record.id), deleteIds: [], cleanupAllowed: false, reason: "suspicious-data-drop" };
  }

  const keep = new Set<string>();
  const keepLatestBy = (keyFor: (record: BackupRecord) => string, limit: number) => {
    const buckets = new Set<string>();
    for (const record of ordered) {
      const key = keyFor(record);
      if (buckets.has(key)) continue;
      if (buckets.size >= limit) break;
      buckets.add(key);
      keep.add(record.id);
    }
  };
  keepLatestBy((record) => dayKey(record.createdAt), options.daily ?? 14);
  keepLatestBy((record) => weekKey(record.createdAt), options.weekly ?? 8);
  keepLatestBy((record) => monthKey(record.createdAt), options.monthly ?? 6);
  return {
    keepIds: ordered.filter((record) => keep.has(record.id)).map((record) => record.id),
    deleteIds: ordered.filter((record) => !keep.has(record.id)).map((record) => record.id),
    cleanupAllowed: true,
  };
}

export function canCreateAutomaticBackup(
  records: BackupRecord[],
  currentSha256: string,
  now = new Date(),
  extraDailyLimit = 2,
): { allowed: boolean; reason?: "daily-copy-exists" | "extra-attempts-exhausted" | "unverified-archive" } {
  if (records.some((record) => !record.verified)) return { allowed: false, reason: "unverified-archive" };
  const today = now.toISOString().slice(0, 10);
  const todayRecords = records.filter((record) => dayKey(record.createdAt) === today);
  if (todayRecords.length < 1) return { allowed: true };
  if (todayRecords.length >= extraDailyLimit + 1) return { allowed: false, reason: "extra-attempts-exhausted" };
  const latest = todayRecords.sort((left, right) => parseDate(right.createdAt).getTime() - parseDate(left.createdAt).getTime())[0];
  if (latest.sha256 === currentSha256) return { allowed: false, reason: "daily-copy-exists" };
  return { allowed: true };
}
