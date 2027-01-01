import { afterAll, describe, expect, it } from "vitest";
import { initializeApp, deleteApp, type FirebaseApp } from "firebase/app";
import { getAuth, connectAuthEmulator, GoogleAuthProvider, signInWithCredential } from "firebase/auth";
import { getDatabase, connectDatabaseEmulator, goOffline, goOnline, ref, set, get } from "firebase/database";
import { OrganizerRepository } from "./repository";
import { emptyOrganizer, patchEntity, wireOrganizer, type OrganizerState } from "./domain";
import { nextOccurrences } from "./schedule";
import { NotificationControl } from "./notificationControl";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) || null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
}
const apps: FirebaseApp[] = [], repos: OrganizerRepository[] = [];
const notificationControls: NotificationControl[] = [];
const projectId = "demo-segodnya-sync";
async function client(suffix: string, token: string, options: { autoConnect?: boolean; initialState?: OrganizerState; pending?: boolean } = {}) {
  const app = initializeApp({ projectId, apiKey: "demo-key", authDomain: `${projectId}.firebaseapp.com`, databaseURL: `https://${projectId}-default-rtdb.firebaseio.com` }, `organizer-${suffix}-${Date.now()}`); apps.push(app);
  const auth = getAuth(app); connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const database = getDatabase(app); connectDatabaseEmulator(database, "127.0.0.1", 9000);
  const result = await signInWithCredential(auth, GoogleAuthProvider.credential(token));
  const storage = new MemoryStorage(), key = `segodnya_organizer_v1:account:${encodeURIComponent(result.user.uid)}`;
  if (options.initialState) storage.setItem(key, JSON.stringify(options.initialState));
  if (options.pending) storage.setItem(`${key}:pending`, "1");
  const repo = new OrganizerRepository(storage, suffix), notificationControl = new NotificationControl(storage); repos.push(repo); notificationControls.push(notificationControl);
  if (options.autoConnect !== false) { await repo.connect(database, result.user.uid); notificationControl.connect(database, result.user.uid); }
  return { database, repo, storage, uid: result.user.uid, notificationControl };
}
afterAll(async () => { repos.forEach((repo) => repo.close()); notificationControls.forEach((control) => control.close()); await Promise.all(apps.map((app) => deleteApp(app))); });

describe("Organizer real RTDB SDK and Google UID emulators", () => {
  it("backs up and restores legacy archived/trash notes before writing the migration", async () => {
    const token = JSON.stringify({ sub: `legacy-notes-${Date.now()}`, email: `legacy-notes-${Date.now()}@example.test`, email_verified: true });
    const a = await client("legacy", token);
    let old = patchEntity(emptyOrganizer(), "archived", "note", { title: "Old archive", body: "keep me", archived: true }, "old-client", 10);
    old = patchEntity(old, "trashed", "note", { title: "Old trash", body: "keep me too", deletedAt: 11 }, "old-client", 11);
    await set(ref(a.database, `segodnya/v2/users/${a.uid}/organizer`), wireOrganizer(old));
    await expect.poll(() => a.repo.snapshot().entities.filter((item) => item.kind === "note" && !item.deletedAt && !item.archived).length).toBe(2);
    const active = a.repo.snapshot().entities.filter((item) => item.kind === "note");
    expect(active).toHaveLength(2); expect(active.every((item) => item.notesUiVersion === 1 && !item.archived && !item.deletedAt)).toBe(true);
    const backup = JSON.parse(a.storage.getItem(`segodnya_organizer_v1:account:${encodeURIComponent(a.uid)}:backups`) || "[]") as { reason: string; state: { entities: unknown[] } }[];
    expect(backup[0].reason.toLocaleLowerCase()).toContain("миграц"); expect(backup[0].state.entities).toHaveLength(2);
    await expect.poll(async () => (await get(ref(a.database, `segodnya/v2/users/${a.uid}/organizer`))).val().collections.notes.every((item: { notesUiVersion?: number; deletedAt?: number; archived?: boolean }) => item.notesUiVersion === 1 && !item.archived && !item.deletedAt)).toBe(true);
  }, 30000);
  it("exchanges organizer data, calendar events and navigation preferences with offline edits", async () => {
    const token = JSON.stringify({ sub: `organizer-${Date.now()}`, email: `organizer-${Date.now()}@example.test`, email_verified: true });
    const a = await client("a", token), b = await client("b", token); expect(a.uid).toBe(b.uid);
    await expect.poll(() => a.repo.status).toBe("Синхронизировано");
    const idleBefore = { ...a.repo.counters }; goOffline(a.database); await expect.poll(() => a.repo.status).toContain("Офлайн"); goOnline(a.database); await expect.poll(() => a.repo.status).toBe("Синхронизировано"); expect(a.repo.counters.commits).toBe(idleBefore.commits);
    a.repo.patch("note", "note", { title: "Synthetic note", body: "Original", deletedAt: 0 });
    a.repo.patch("category", "category", { title: "Synthetic category", deletedAt: 0 });
    a.repo.patch("reminder", "reminder", { title: "Synthetic reminder", enabled: true, schedule: { repeat: "daily", startDate: "2026-01-01", times: ["08:00", "18:00"], zone: "Asia/Novosibirsk", days: [], monthDay: 1, intervalDays: 1 }, deletedAt: 0 });
    a.repo.patch("calendar:event", "assignment", { organizerFeature: "calendarEvent", calendarEventId: "event", title: "Synthetic event", startDate: "2026-11-16", endDate: "2026-11-17", allDay: true, zone: "Asia/Novosibirsk", allDayNotifyTime: "09:00", color: "#5873a1", reminderOffsetsMinutes: [0, 15], deletedAt: 0 });
    a.repo.patch("preference:navigation:mobile", "assignment", { organizerFeature: "navigationPreference", preferenceId: "navigation:mobile", value: ["today", "all", "calendar", "notes"] });
    await expect.poll(() => b.repo.snapshot().entities.length).toBe(5);
    await expect.poll(() => a.repo.status).toBe("Синхронизировано");
    await expect.poll(() => b.repo.entities().find((item) => item.organizerFeature === "navigationPreference")?.value).toEqual(["today", "all", "calendar", "notes"]);
    b.repo.patch("calendar:event", "assignment", { location: "Updated remotely" });
    await expect.poll(() => a.repo.entities().find((item) => item.organizerFeature === "calendarEvent")?.location).toBe("Updated remotely");
    a.repo.patch("calendar:event", "assignment", { deletedAt: Date.now() });
    await expect.poll(() => Number(b.repo.entities().find((item) => item.organizerFeature === "calendarEvent")?.deletedAt)).toBeGreaterThan(0);
    goOffline(b.database); await expect.poll(() => b.repo.status).toContain("Офлайн");
    b.repo.patch("note", "note", { body: "Offline B" }); a.repo.patch("note", "note", { body: "Online A" });
    await expect.poll(() => a.repo.status).toBe("Синхронизировано"); goOnline(b.database);
    await expect.poll(() => b.repo.snapshot().entities.filter((item) => item.kind === "note").length).toBe(2);
    await expect.poll(() => a.repo.snapshot().entities.filter((item) => item.kind === "note").length).toBe(2);
    const bodies = a.repo.snapshot().entities.filter((item) => item.kind === "note").map((item) => item.body);
    expect(bodies).toContain("Offline B"); expect(bodies).toContain("Online A");
    await set(ref(a.database, `segodnya/v2/users/${a.uid}/state`), { syncVersion: 2, revision: 99, state: { tasks: [{ id: "legacy", title: "Legacy write" }] } });
    const cloud = await get(ref(a.database, `segodnya/v2/users/${a.uid}/organizer`)); expect(cloud.val().collections.notes).toHaveLength(2);
    expect(cloud.val().collections.categories).toHaveLength(1); expect(cloud.val().collections.reminders).toHaveLength(1);
    expect(cloud.val().collections.assignments).toHaveLength(2);
    expect(cloud.val().collections).not.toHaveProperty("calendarEvents"); expect(cloud.val().collections).not.toHaveProperty("preferences");
    await expect.poll(() => a.repo.status).toBe("Синхронизировано"); await expect.poll(() => b.repo.status).toBe("Синхронизировано");
    const before = [{ ...a.repo.counters }, { ...b.repo.counters }];
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(a.repo.counters).toEqual(before[0]); expect(b.repo.counters).toEqual(before[1]);
    await a.repo.connect(a.database, null); expect(a.repo.snapshot().entities).toHaveLength(0);
    await a.repo.connect(a.database, a.uid); await expect.poll(() => a.repo.snapshot().entities.length).toBe(6);
  }, 30000);
  it("merges pending local edits before rewriting a legacy 1.0.7 organizer envelope", async () => {
    const token = JSON.stringify({ sub: `projection-repair-${Date.now()}`, email: `projection-repair-${Date.now()}@example.test`, email_verified: true });
    const local = patchEntity(emptyOrganizer(), "calendar:local-pending", "assignment", { organizerFeature: "calendarEvent", calendarEventId: "local-pending", title: "Local pending event", startDate: "2026-11-22", endDate: "2026-11-22", allDay: true, zone: "Asia/Novosibirsk", allDayNotifyTime: "09:00", color: "#5873a1", reminderOffsetsMinutes: [60], deletedAt: 0 }, "local-device", 10);
    const a = await client("projection-a", token, { autoConnect: false, initialState: local, pending: true });
    const b = await client("projection-b", token, { autoConnect: false });
    expect(a.uid).toBe(b.uid);
    const path = `segodnya/v2/users/${a.uid}/organizer`;
    const legacyEvent = { id: "legacy-event", kind: "calendarEvent", title: "Legacy calendar entry", startDate: "2026-11-21", endDate: "2026-11-21", allDay: true, zone: "Asia/Novosibirsk", allDayNotifyTime: "09:00", color: "#5873a1", reminderOffsetsMinutes: [30], deletedAt: 0 };
    await set(ref(a.database, path), { schemaVersion: 1, revision: 3, collections: { categories: [], assignments: [], notes: [], reminders: [], occurrences: [], calendarEvents: [legacyEvent], preferences: [{ id: "navigation:mobile", kind: "preference", value: ["inbox", "today"] }] }, notificationProjection: { reminders: [], occurrences: [], revision: 3 } });
    await a.repo.connect(a.database, a.uid); await b.repo.connect(b.database, b.uid);
    await expect.poll(() => a.repo.entities().some((item) => item.organizerFeature === "calendarEvent" && item.calendarEventId === "legacy-event")).toBe(true);
    await expect.poll(() => a.repo.entities().some((item) => item.organizerFeature === "navigationPreference" && item.preferenceId === "navigation:mobile")).toBe(true);
    await expect.poll(() => a.repo.entities().some((item) => item.calendarEventId === "local-pending")).toBe(true);
    await expect.poll(() => b.repo.entities().some((item) => item.calendarEventId === "local-pending")).toBe(true);
    await expect.poll(async () => { const cloud = (await get(ref(a.database, path))).val(); return cloud.collections.assignments?.some((item: { calendarEventId?: string }) => item.calendarEventId === "legacy-event") && cloud.notificationProjection.reminders?.some((item: { id: string }) => item.id === "calendar:legacy-event:30"); }).toBe(true);
    await expect.poll(() => a.repo.status).toBe("Синхронизировано"); await expect.poll(() => b.repo.status).toBe("Синхронизировано");
    const repaired = (await get(ref(a.database, path))).val();
    expect(repaired.collections).not.toHaveProperty("calendarEvents"); expect(repaired.collections).not.toHaveProperty("preferences");
    expect(repaired.collections.assignments).toEqual(expect.arrayContaining([expect.objectContaining({ organizerFeature: "calendarEvent", calendarEventId: "legacy-event" }), expect.objectContaining({ organizerFeature: "navigationPreference", preferenceId: "navigation:mobile" })]));
    const stable = [{ ...a.repo.counters }, { ...b.repo.counters }]; await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(a.repo.counters).toEqual(stable[0]); expect(b.repo.counters).toEqual(stable[1]);
  }, 30000);
  it("delivers a native offline action once and preserves the recurring reminder", async () => {
    const subject = `native-offline-${Date.now()}`;
    const token = JSON.stringify({ sub: subject, email: subject + "@example.test", email_verified: true });
    const a = await client("native-offline-a", token), b = await client("native-offline-b", token);
    const schedule = { repeat: "daily", startDate: "2026-01-01", times: ["08:00"], zone: "UTC", days: [], monthDay: 1, intervalDays: 1 };
    a.repo.patch("daily", "reminder", { title: "Fixture reminder", enabled: true, schedule });
    await expect.poll(() => b.repo.entities().some(entity => entity.id === "daily")).toBe(true);
    await expect.poll(() => a.repo.syncDiagnostics()).toMatchObject({ ready: true, pending: false, busy: false });

    goOffline(a.database);
    await expect.poll(() => a.repo.status).toContain("Офлайн");
    const at = Date.now() - 60_000, recordedAt = Date.now();
    const action = { scope: a.uid, id: "daily", at, recordedAt, state: "snoozed" as const, snoozeUntil: recordedAt + 300_000 };
    expect(a.repo.applyNotificationAction({ ...action, scope: "another-uid" })).toBe(false);
    expect(a.repo.applyNotificationAction(action)).toBe(true);
    const first = a.repo.snapshot();
    expect(a.repo.applyNotificationAction(action)).toBe(true);
    expect(a.repo.snapshot()).toEqual(first);
    expect(b.repo.entities().filter(entity => entity.kind === "occurrence")).toHaveLength(0);

    goOnline(a.database);
    await expect.poll(() => b.repo.entities().filter(entity => entity.kind === "occurrence")).toEqual([
      expect.objectContaining({ state: "snoozed", at, snoozeUntil: action.snoozeUntil }),
    ]);
    const syncedSchedule = b.repo.entities().find(entity => entity.id === "daily")?.schedule;
    expect(nextOccurrences(syncedSchedule, at, 3)).toEqual(nextOccurrences(schedule, at, 3));
    await expect.poll(() => a.repo.status).toBe("Синхронизировано");
    goOffline(a.database);
    await expect.poll(() => a.repo.status).toContain("Офлайн");
    const occurrenceId = `occurrence:daily:${at}`;
    b.repo.patch(occurrenceId, "occurrence", { state: "done", snoozeUntil: 0 });
    await expect.poll(() => b.repo.status).toBe("Синхронизировано");
    expect(a.repo.applyNotificationAction({ ...action, recordedAt: recordedAt + 100, snoozeUntil: recordedAt + 600_000 })).toBe(true);
    goOnline(a.database);
    await expect.poll(() => a.repo.entities().find(entity => entity.id === occurrenceId)?.state).toBe("done");
    expect(b.repo.entities().filter(entity => entity.kind === "occurrence")).toHaveLength(1);
  });
  it("synchronizes the master notification switch per Google UID and keeps it separate from organizer data", async () => {
    const token = JSON.stringify({ sub: `notification-setting-${Date.now()}`, email: `notification-setting-${Date.now()}@example.test`, email_verified: true });
    const a = await client("notifications-a", token), b = await client("notifications-b", token); expect(a.uid).toBe(b.uid);
    await expect.poll(() => a.notificationControl.ready && b.notificationControl.ready).toBe(true);
    expect(a.notificationControl.enabled).toBe(true); expect(b.notificationControl.enabled).toBe(true);
    const organizerBefore = await get(ref(a.database, `segodnya/v2/users/${a.uid}/organizer`));
    await a.notificationControl.setEnabled(false);
    await expect.poll(() => b.notificationControl.enabled).toBe(false);
    expect((await get(ref(a.database, `segodnya/v2/users/${a.uid}/notificationSettings/allEnabled`))).val()).toBe(false);
    expect((await get(ref(a.database, `segodnya/v2/users/${a.uid}/organizer`))).val()).toEqual(organizerBefore.val());
    goOffline(a.database); await expect.poll(() => a.notificationControl.enabled).toBe(false);
    const offlineWrite = a.notificationControl.setEnabled(true); expect(a.notificationControl.enabled).toBe(true);
    goOnline(a.database); await offlineWrite; await expect.poll(() => b.notificationControl.enabled).toBe(true);
  }, 30000);
});

it("keeps cleared habit history retired across two RTDB clients and late legacy uploads", async () => {
  const { readHabits, restartHabits, saveHabit, saveHabitMark } = await import("./habitsRepository");
  const subject = `habits-restart-${Date.now()}`;
  const token = JSON.stringify({ sub: subject, email: subject + "@example.test", email_verified: true });
  const a = await client("restart-a", token), b = await client("restart-b", token);
  const day = "2026-11-27";
  saveHabit(a.repo, { id: "reset", title: "QA", purpose: "", cue: "", description: "", order: 0, archived: false },
    { effectiveOn: day, policy: { startsOn: day, type: "check", target: null, unit: "", cadence: "daily",
      weekdays: [], frequency: 1, reminder: "18:00", active: true } });
  saveHabitMark(a.repo, "reset", day, { result: "recorded", amount: null, comment: "before reset" });
  await expect.poll(() => readHabits(b.repo)[0]?.marks.size).toBe(1);
  goOffline(b.database);
  await expect.poll(() => b.repo.status).toContain("Офлайн");
  await restartHabits(a.repo, ["reset"], day, true);
  await expect.poll(() => a.repo.status).toBe("Синхронизировано");
  b.repo.patch("habit-mark:reset:" + day, "assignment", {
    habitMark: { result: "recorded", amount: null, comment: "late upload" }, deletedAt: 0,
  });
  goOnline(b.database);
  await expect.poll(() => readHabits(b.repo)[0]?.periods.length).toBe(1);
  await expect.poll(() => b.repo.status).toBe("Синхронизировано");
  expect(readHabits(b.repo)[0].marks.size).toBe(0);
  const path = ref(a.database, `segodnya/v2/users/${a.uid}/organizer`);
  const wire = () => get(path).then(snapshot => snapshot.val());
  await expect.poll(async () => (await wire()).collections.assignments.find((row: { id: string }) =>
    row.id === "habit-mark:reset:" + day)?.habitMark).toBeUndefined();
  const period = readHabits(a.repo)[0].periods[0];
  saveHabitMark(a.repo, "reset", day, { result: "recorded", amount: null, comment: "new period" }, period.id);
  await expect.poll(() => readHabits(b.repo)[0]?.marks.get(day)?.comment).toBe("new period");
  await expect.poll(() => a.repo.status).toBe("Синхронизировано");
  const revision = (await wire()).revision;
  await new Promise(resolve => setTimeout(resolve, 1200));
  expect((await wire()).revision).toBe(revision);
}, 30000);

it("converges after RTDB strips a legacy client's null Focus target", async () => {
  const unique = Date.now();
  const token = JSON.stringify({ sub: `focus-null-${unique}`, email: `focus-null-${unique}@example.test`, email_verified: true });
  const entity = { id: "focus:test", kind: "assignment" as const, organizerFeature: "focusSession", focusSeconds: 60, focusTarget: null };
  const base = patchEntity(emptyOrganizer(), entity.id, entity.kind, entity, "legacy", 10);
  const clock = { clock: 10, deviceId: "legacy", baseRevision: 0 };
  const legacy: OrganizerState = { schemaVersion: 1, entities: [
    { ...base.entities[0], focusTarget: null, fieldClocks: { ...base.entities[0].fieldClocks, focusTarget: clock } },
  ] };
  const a = await client("focus-web", token, { autoConnect: false, initialState: legacy, pending: true });
  const path = ref(a.database, `segodnya/v2/users/${a.uid}/organizer`);
  await set(path, wireOrganizer(legacy, 1));
  expect((await get(path)).val().collections.assignments[0]).not.toHaveProperty("focusTarget");
  await a.repo.connect(a.database, a.uid);
  const b = await client("focus-android", token, { initialState: legacy, pending: true });
  await expect.poll(() => [a.repo.status, b.repo.status]).toEqual(["Синхронизировано", "Синхронизировано"]);
  const revision = (await get(path)).val().revision;
  const counters = [{ ...a.repo.counters }, { ...b.repo.counters }];
  await new Promise(resolve => setTimeout(resolve, 1500));
  expect([a.repo.counters, b.repo.counters]).toEqual(counters);
  expect((await get(path)).val().revision).toBe(revision);
  expect(b.repo.entities()[0]).toMatchObject({ focusSeconds: 60, deletedFields: { focusTarget: clock } });
});
