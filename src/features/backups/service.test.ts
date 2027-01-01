import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import type { CloudBackupSnapshot } from "./service";

const harness = vi.hoisted(() => ({
  files: [] as Array<Record<string, any>>,
  bodies: new Map<string, string>(),
  nextId: 0,
  loseUploadResponse: false,
  failBeforeCommit: false,
  uploadCount: 0,
  folderError: null as Error | null,
  authListener: null as null | ((user: unknown) => void),
  authAccess: vi.fn(async (_user: User, _interactive: boolean) => undefined),
}));

vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_auth: unknown, listener: (user: unknown) => void) => {
    harness.authListener = listener;
    return () => { harness.authListener = null; };
  },
}));

vi.mock("./driveAuth", () => ({
  DriveConsentRequired: class DriveConsentRequired extends Error {},
  DriveAuthorization: class {
    clear = vi.fn();
    getAccess = harness.authAccess;
  },
}));

vi.mock("./driveApi", () => ({
  DriveApiError: class DriveApiError extends Error {},
  GoogleDriveApi: class {
    ensureBackupFolder = vi.fn(async () => {
      if (harness.folderError) throw harness.folderError;
      return { id: "fixture-folder", name: "Сегодня — резервные копии", mimeType: "application/vnd.google-apps.folder" };
    });
    listArchives = vi.fn(async () => structuredClone(harness.files));
    reserveArchiveId = async () => `fixture-archive-${++harness.nextId}`;
    findArchiveById = async (id: string) => structuredClone(harness.files.find(file => file.id === id) ?? null);
    uploadArchive = vi.fn(async (folderId: string, name: string, json: string, properties: Record<string, string>, _interactive: boolean, id: string) => {
      harness.uploadCount++;
      if (harness.failBeforeCommit) throw new Error("Fixture: upload not committed");
      const file = { id, name, mimeType: "application/json", parents: [folderId], createdTime: new Date().toISOString(), appProperties: { segodnyaBackup: "1", ...properties, operationId: id } };
      harness.files.unshift(file);
      harness.bodies.set(id, json);
      if (harness.loseUploadResponse) throw new Error("Fixture: response lost after commit");
      return structuredClone(file);
    });
    downloadArchive = vi.fn(async (id: string) => harness.bodies.get(id) || "");
    markArchiveVerified = vi.fn(async (id: string) => {
      const file = harness.files.find((item) => item.id === id);
      if (!file) throw new Error("fixture archive missing");
      file.appProperties.verified = "true";
      return { id, appProperties: { ...file.appProperties } };
    });
    deleteArchive = vi.fn(async (id: string) => {
      harness.files = harness.files.filter((item) => item.id !== id);
      harness.bodies.delete(id);
    });
  },
}));

import { DriveBackupService, backupContentHash } from "./service";
import { createVerifiedBackup } from "./backupFormat";
import { setupBackupUI } from "./ui";

const uid = "fixture-google-uid";
const user = {
  uid,
  providerData: [{ providerId: "google.com", uid: "fixture-google-subject" }],
} as unknown as User;

function snapshot(version = "1.0.10", taskTitle = "Fixture task"): CloudBackupSnapshot {
  return {
    tasks: [{ id: "fixture-task", title: taskTitle, steps: [{ id: "fixture-step", text: "Fixture step", children: [{ id: "fixture-substep", text: "Fixture substep" }] }] }],
    tombstones: { "fixture-deleted-task": { deletedAt: 123 } },
    theme: "dark",
    organizer: { schemaVersion: 1, entities: [
      { id: "fixture-category", kind: "category", title: "Fixture category", updatedAt: 1 },
      { id: "fixture-note", kind: "note", title: "Fixture note", body: "Synthetic only", updatedAt: 2 },
      { id: "fixture-reminder", kind: "reminder", title: "Fixture reminder", schedule: { repeat: "once", startDate: "2026-11-20", times: ["08:00"], zone: "UTC", days: [], monthDay: 1, intervalDays: 1 }, updatedAt: 3 },
      { id: "fixture-event", kind: "assignment", organizerFeature: "calendarEvent", calendarEventId: "fixture-event", title: "Fixture event", startDate: "2026-11-20", endDate: "2026-11-20", allDay: true, zone: "UTC", updatedAt: 4 },
    ] },
    notificationEnabled: false,
    stateRevision: 41,
    organizerRevision: 52,
    version,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(predicate()).toBe(true);
}

describe("DriveBackupService end-to-end orchestration", () => {
  beforeEach(() => {
    harness.files = [];
    harness.bodies.clear();
    harness.nextId = 0;
    harness.loseUploadResponse = false;
    harness.failBeforeCommit = false;
    harness.uploadCount = 0;
    harness.folderError = null;
    harness.authListener = null;
    harness.authAccess.mockClear();
    localStorage.clear();
  });

  afterEach(() => localStorage.clear());

  it("creates and verifies a complete RTDB snapshot after the user's one-time Drive consent", async () => {
    const source = snapshot();
    const readSnapshot = vi.fn(async (requestedUser: User) => {
      expect(requestedUser.uid).toBe(uid);
      return source;
    });
    const manager = new DriveBackupService(() => user, readSnapshot);
    await manager.setUser(user);

    await manager.connectDrive();

    expect(readSnapshot).toHaveBeenCalledOnce();
    expect(harness.authAccess).toHaveBeenCalledWith(user, true);
    expect(manager.state).toMatchObject({ connected: true, automatic: true, busy: false, error: "", copies: [{ verified: true }] });
    const stored = JSON.parse(harness.bodies.get("fixture-archive-1") || "null");
    expect(stored).toMatchObject({
      app: "Сегодня",
      formatVersion: 2,
      version: "1.0.10",
      state: { tasks: [{ id: "fixture-task" }], tombstones: { "fixture-deleted-task": { deletedAt: 123 } }, ui: { theme: "dark" } },
      organizer: { entities: expect.arrayContaining([
        expect.objectContaining({ kind: "category" }), expect.objectContaining({ kind: "note" }),
        expect.objectContaining({ kind: "reminder" }), expect.objectContaining({ organizerFeature: "calendarEvent" }),
      ]) },
      notificationSettings: { allEnabled: false },
      backup: { source: "rtdb-confirmed", revisions: { state: 41, organizer: 52, notificationSettings: "confirmed" } },
    });
    expect(stored.integrity).toMatchObject({ algorithm: "SHA-256", sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(manager.state.lastVerifiedAt).toBeTruthy();
  });

  it("creates the next copy automatically after an app sync event without manual export", async () => {
    let current = snapshot("1.0.10", "Fixture task v1");
    const manager = new DriveBackupService(() => user, async () => current);
    await manager.setUser(user);
    await manager.connectDrive();
    current = snapshot("1.0.10", "Fixture task v2");

    await manager.maybeBackup("sync");

    // Retention keeps the newest daily archive, replacing the older same-day file.
    expect(harness.files).toHaveLength(1);
    expect(JSON.parse(harness.bodies.get("fixture-archive-2") || "null").state.tasks[0].title).toBe("Fixture task v2");
    expect(manager.state.copies[0]).toMatchObject({ verified: true, counts: { tasks: 1, notes: 1, reminders: 1, calendarEvents: 1 } });
  });

  it("recovers an accepted upload after restarting without sending another POST", async () => {
    const first = new DriveBackupService(() => user, async () => snapshot());
    await first.setUser(user);
    harness.loseUploadResponse = true;
    await expect(first.connectDrive()).rejects.toThrow("response lost after commit");
    expect(harness.files[0].appProperties.verified).toBe("pending");
    expect(harness.uploadCount).toBe(1);

    const restarted = new DriveBackupService(() => user, async () => snapshot());
    await restarted.setUser(user);
    await waitFor(() => restarted.state.copies[0]?.verified === true);
    expect(restarted.state.lastVerifiedAt).toBeTruthy();
    expect(harness.files).toHaveLength(1);
    expect(harness.uploadCount).toBe(1);
  });

  it("retries an uncommitted upload under the same reserved ID", async () => {
    const manager = new DriveBackupService(() => user, async () => snapshot());
    await manager.setUser(user);
    harness.failBeforeCommit = true;
    await expect(manager.connectDrive()).rejects.toThrow("upload not committed");
    expect(harness.files).toHaveLength(0);
    harness.failBeforeCommit = false;
    await manager.maybeBackup("online");
    expect(harness.files).toHaveLength(1);
    expect(harness.files[0]).toMatchObject({ id: "fixture-archive-1", appProperties: { verified: "true" } });
    expect(harness.nextId).toBe(1);
  });

  it("discards a competing foreground plan after the Worker verifies the same contents", async () => {
    const manager = new DriveBackupService(() => user, async () => snapshot());
    const journalKey = `segodnya_drive_backup_v1:account:${encodeURIComponent(uid)}:pending-upload`;
    await manager.setUser(user);
    harness.failBeforeCommit = true;
    await expect(manager.connectDrive()).rejects.toThrow("upload not committed");
    const pending = JSON.parse(localStorage.getItem(journalKey)!);
    const workerId = "worker-archive";
    harness.files.push({ id: workerId, name: pending.filename, mimeType: "application/json", parents: [pending.folderId],
      appProperties: { ...pending.properties, operationId: workerId, segodnyaBackup: "1", verified: "true", backgroundWorker: "1" } });
    harness.bodies.set(workerId, pending.json);
    harness.failBeforeCommit = false;
    await manager.maybeBackup("online");
    expect(localStorage.getItem(journalKey)).toBeNull();
    expect(harness.files.map(file => file.id)).toEqual([workerId]);
    expect(harness.uploadCount).toBe(1);
    expect(manager.state.copies).toEqual([expect.objectContaining({ id: workerId, verified: true })]);
  });

  it("backs up the current snapshot without replaying a missing stale upload", async () => {
    let current = snapshot();
    const manager = new DriveBackupService(() => user, async () => current);
    await manager.setUser(user);
    harness.failBeforeCommit = true;
    await expect(manager.connectDrive()).rejects.toThrow("upload not committed");
    harness.failBeforeCommit = false;
    current = snapshot("1.0.16", "New fixture");
    await manager.maybeBackup("online");
    expect(manager.state.error).toBe("");
    expect(harness.files).toEqual([expect.objectContaining({ id: "fixture-archive-2", appProperties: expect.objectContaining({ verified: "true" }) })]);
    expect(harness.bodies.get("fixture-archive-2")).toContain("New fixture");
    expect(harness.uploadCount).toBe(2);
    current = snapshot();
    await manager.maybeBackup("online");
    expect(harness.files.map(file => file.id).sort()).toEqual(["fixture-archive-1", "fixture-archive-2"]);
    expect(harness.files.every(file => file.appProperties.verified === "true")).toBe(true);
    expect(harness.nextId).toBe(2);
  });

  it("wires the active app sync-success event to automatic backup creation", async () => {
    document.body.innerHTML = '<section id="settingsView"></section>';
    localStorage.setItem(`segodnya_drive_backup_v1:account:${encodeURIComponent(uid)}`, JSON.stringify({ connected: true, automatic: true }));
    let current = snapshot("1.0.10", "Fixture task v1");
    const readSnapshot = vi.fn(async () => current);
    const cleanup = setupBackupUI({} as never, { getUser: () => user, readSnapshot, mergeArchive: vi.fn(async () => undefined) });
    harness.authListener?.(user);
    await waitFor(() => harness.files.length === 1 && document.getElementById("driveBackupStatus")?.textContent?.includes("автоматические копии включены") === true);

    current = snapshot("1.0.10", "Fixture task v2");
    window.dispatchEvent(new Event("segodnya-sync-success"));
    await waitFor(() => JSON.parse(harness.bodies.get("fixture-archive-2") || "null")?.state?.tasks?.[0]?.title === "Fixture task v2");
    await waitFor(() => document.getElementById("driveBackupStatus")?.textContent?.includes("автоматические копии включены") === true);

    expect(readSnapshot).toHaveBeenCalledTimes(2);
    expect(document.getElementById("driveBackupStatus")?.textContent).toContain("автоматические копии включены");
    cleanup.dispose();
  });

  it("automatically creates a startup copy when this user's local Drive consent was already enabled", async () => {
    localStorage.setItem(`segodnya_drive_backup_v1:account:${encodeURIComponent(uid)}`, JSON.stringify({ connected: true, automatic: true }));
    const manager = new DriveBackupService(() => user, async () => snapshot());

    await manager.setUser(user);
    await waitFor(() => harness.files.length === 1 && manager.state.copies[0]?.verified === true);

    expect(manager.state.automatic).toBe(true);
  });

  it("keys native backup deduplication by content, including device theme and notification settings", async () => {
    const first = snapshot();
    const baseline = await createVerifiedBackup({ ...first, id: "first", exportedAt: "2026-11-20T00:00:00Z" });
    const repeated = await createVerifiedBackup({ ...first, id: "retry", exportedAt: "2026-11-20T06:00:00Z" });
    const themeChanged = await createVerifiedBackup({ ...first, theme: "light" });
    const alertsChanged = await createVerifiedBackup({ ...first, notificationEnabled: true });
    const hash = await backupContentHash(baseline.payload);
    expect(await backupContentHash(repeated.payload)).toBe(hash);
    expect(await backupContentHash(themeChanged.payload)).not.toBe(hash);
    expect(await backupContentHash(alertsChanged.payload)).not.toBe(hash);
  });
  it("ignores RTDB empty deletion maps without ignoring actual field deletions", async () => {
    const baseline = await createVerifiedBackup(snapshot());
    const state = baseline.payload.state;
    const withDeletedFields = (deletedFields: unknown) => ({
      ...baseline.payload,
      state: { ...state, tasks: state.tasks.map((task) => ({ ...task, deletedFields })) },
    }) as typeof baseline.payload;
    const absent = await backupContentHash(withDeletedFields(undefined));
    expect(await backupContentHash(withDeletedFields({}))).toBe(absent);
    expect(await backupContentHash(withDeletedFields({ note: { rev: 1, deviceId: "fixture" } }))).not.toBe(absent);
  });
  it("aborts a staged upload when the account changes during snapshot capture", async () => {
    let current = user;
    let resolveSnapshot!: (value: CloudBackupSnapshot) => void;
    const pending = new Promise<CloudBackupSnapshot>((resolve) => { resolveSnapshot = resolve; });
    const capture = vi.fn(() => pending);
    const manager = new DriveBackupService(() => current, capture);
    await manager.setUser(user);
    const operation = manager.connectDrive();
    const rejected = expect(operation).rejects.toThrow("Аккаунт приложения изменился");
    await waitFor(() => capture.mock.calls.length === 1);
    current = { ...user, uid: "second-fixture-account" } as User;
    await manager.setUser(current);
    resolveSnapshot(snapshot());
    await rejected;
    expect(harness.files).toHaveLength(0);
    expect(manager.state).toMatchObject({ userUid: current.uid, connected: false, copies: [] });
  });
  it("does not upload a duplicate when a sync produces an identical snapshot", async () => {
    const manager = new DriveBackupService(() => user, async () => snapshot());
    await manager.setUser(user);
    await manager.connectDrive();

    await manager.maybeBackup("sync");

    expect(harness.files).toHaveLength(1);
    expect(manager.state.error).toBe("");
  });

  it("can refresh revoked or expired Drive consent without disconnecting the user's archive", async () => {
    const manager = new DriveBackupService(() => user, async () => snapshot());
    await manager.setUser(user);
    await manager.connectDrive();
    harness.authAccess.mockClear();

    await manager.reconnectDrive();

    expect(harness.authAccess).toHaveBeenCalledWith(user, true);
    expect(manager.state).toMatchObject({ connected: true, automatic: true, error: "", copies: [{ verified: true }] });
    expect(harness.files).toHaveLength(1);
  });

  it("resumes automatic backups after a new browser session reconnects", async () => {
    const firstSession = new DriveBackupService(() => user, async () => snapshot());
    await firstSession.setUser(user);
    await firstSession.connectDrive();
    const originalId = firstSession.state.copies[0]!.id;

    harness.folderError = new Error("Переподключите Google Диск");
    let current = snapshot();
    const restarted = new DriveBackupService(() => user, async () => current);
    await restarted.setUser(user);
    await waitFor(() => restarted.state.error.includes("Переподключите"));
    harness.folderError = null;
    await restarted.reconnectDrive();
    expect(restarted.state.copies[0]?.id).toBe(originalId);
    expect(harness.nextId).toBe(1);
    expect((await restarted.downloadAndVerify(originalId)).integrity).toBe("verified");

    current = snapshot("1.0.10", "Changed in the reopened session");
    await restarted.maybeBackup("sync");
    const latest = await restarted.downloadAndVerify(restarted.state.copies[0]!.id);
    expect(latest.integrity).toBe("verified");
    await restarted.maybeBackup("sync");
    expect(harness.nextId).toBe(2);
  });

  it("refreshes stale history when an archive was removed by another client", async () => {
    const manager = new DriveBackupService(() => user, async () => snapshot());
    await manager.setUser(user);
    await manager.connectDrive();
    const id = manager.state.copies[0]!.id;
    harness.files = [];
    harness.bodies.delete(id);
    await expect(manager.downloadAndVerify(id)).rejects.toThrow("История обновлена");
    expect(manager.state.copies).toHaveLength(0);
  });
});
