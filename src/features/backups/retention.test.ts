import { describe, expect, it } from "vitest";
import { canCreateAutomaticBackup, decideRetention, isVerifiedBackupOverdue, MAX_DAILY_BACKUP_ATTEMPTS, type BackupRecord } from "./retention";
import type { BackupCounts } from "./backupFormat";

const base: BackupCounts = { tasks: 10, taskSteps: 2, taskSubsteps: 1, taskTombstones: 0, organizerEntities: 5,
  categories: 1, assignments: 1, notes: 1, reminders: 1, occurrences: 0, calendarEvents: 0 };
const records: BackupRecord[] = Array.from({ length: 70 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 8, 10 + index, 12));
  return { id: `backup-${index}`, createdAt: date.toISOString(), verified: true, counts: base, sha256: `hash-${index}` };
});

describe("backup retention", () => {
  it("warns only for an enabled verified backup older than 48 hours", () => {
    const saved = "2026-11-19T08:00:00.000Z";
    const edge = Date.parse(saved) + 48 * 3600000;
    expect(isVerifiedBackupOverdue(true, saved, edge)).toBe(false);
    expect(isVerifiedBackupOverdue(true, saved, edge + 1)).toBe(true);
    expect(isVerifiedBackupOverdue(false, saved, edge + 1)).toBe(false);
    expect(isVerifiedBackupOverdue(true, null, edge + 1)).toBe(false);
  });
  it("permits changed content past the old three-copy limit and caps eight attempts", () => {
    const now = new Date("2026-11-19T12:00:00.000Z");
    const today = Array.from({ length: 8 }, (_, i) => ({ ...records[0]!, id: String(i), createdAt: now.toISOString() }));
    expect(canCreateAutomaticBackup(today.slice(0, 3), "changed", now, MAX_DAILY_BACKUP_ATTEMPTS - 1).allowed).toBe(true);
    expect(canCreateAutomaticBackup(today, "changed", now, MAX_DAILY_BACKUP_ATTEMPTS - 1).allowed).toBe(false);
  });
  it("keeps the union of recent daily, weekly and monthly representatives", () => {
    const decision = decideRetention(records, base);
    expect(decision.cleanupAllowed).toBe(true);
    expect(decision.keepIds).toContain("backup-69");
    expect(decision.keepIds.length).toBeGreaterThanOrEqual(14);
    expect(decision.deleteIds.length).toBeGreaterThan(0);
    expect(new Set([...decision.keepIds, ...decision.deleteIds]).size).toBe(records.length);
  });

  it("never prunes when archive verification is incomplete", () => {
    const decision = decideRetention([{ ...records[0], verified: false }], base);
    expect(decision).toMatchObject({ cleanupAllowed: false, deleteIds: [], reason: "unverified-archive" });
  });

  it("disables cleanup after suspicious mass disappearance", () => {
    const decision = decideRetention(records, { ...base, tasks: 1, organizerEntities: 1, taskSteps: 0, taskSubsteps: 0 });
    expect(decision).toMatchObject({ cleanupAllowed: false, deleteIds: [], reason: "suspicious-data-drop" });
  });

  it("does not duplicate an unchanged daily snapshot and caps extra automatic copies", () => {
    const today = "2026-11-19T10:00:00.000Z";
    const todayRecord = { ...records[0], createdAt: today, sha256: "same" };
    expect(canCreateAutomaticBackup([todayRecord], "same", new Date(today))).toMatchObject({ allowed: false, reason: "daily-copy-exists" });
    const attempts = [0, 1, 2].map((index) => ({ ...todayRecord, id: `today-${index}`, sha256: `hash-${index}` }));
    expect(canCreateAutomaticBackup(attempts, "new-hash", new Date(today))).toMatchObject({ allowed: false, reason: "extra-attempts-exhausted" });
  });
});
