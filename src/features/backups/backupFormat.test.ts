import { describe, expect, it } from "vitest";
import { createVerifiedBackup, inspectBackup } from "./backupFormat";

const countsSeed = {
  version: "1.0.9",
  exportedAt: "2026-11-19T08:00:00.000Z",
  tasks: [{ id: "task-1", title: "Fixture task", steps: [{ id: "step-1", text: "Child", done: false, children: [{ id: "sub-1", text: "Nested" }] }] }],
  tombstones: { "task-old": 1760000000000 },
  theme: "dark",
  organizer: { schemaVersion: 1, entities: [
    { id: "cat-1", kind: "category", title: "Fixture category", updatedAt: 10 },
    { id: "note-1", kind: "note", title: "Fixture note", body: "Fake note body", updatedAt: 11 },
    { id: "reminder-1", kind: "reminder", title: "Fixture reminder", schedule: { startDate: "2026-11-20", times: ["08:00"], repeat: "once", zone: "UTC", days: [], monthDay: 1, intervalDays: 1 }, updatedAt: 12 },
    { id: "event-1", kind: "assignment", organizerFeature: "calendarEvent", calendarEventId: "event-1", title: "Fixture event", startDate: "2026-11-20", endDate: "2026-11-20", allDay: true, zone: "UTC", updatedAt: 13 },
  ] },
  notificationEnabled: false,
  stateRevision: 7,
  organizerRevision: 12,
  id: "fixture-archive-1",
};

describe("Google Drive backup archive", () => {
  it("creates a complete RTDB-confirmed snapshot with stable SHA-256 and expected record counts", async () => {
    const backup = await createVerifiedBackup(countsSeed);
    expect(backup.payload.formatVersion).toBe(2);
    expect(backup.payload.state.tasks).toHaveLength(1);
    expect(backup.payload.state.tombstones).toHaveProperty("task-old");
    expect(backup.payload.organizer.entities).toHaveLength(4);
    expect(backup.payload.notificationSettings).toEqual({ allEnabled: false });
    expect(backup.counts).toMatchObject({ tasks: 1, taskSteps: 1, taskSubsteps: 1, taskTombstones: 1, categories: 1, notes: 1, reminders: 1, calendarEvents: 1 });
    expect(backup.json).not.toContain("accessToken");
    expect((await inspectBackup(backup.json)).integrity).toBe("verified");
  });


  it("preserves persistent reminder settings, quiet hours, and completion receipts", async () => {
    const alertPolicy = { mode: "persistent", repeatMinutes: 30, snoozeMinutes: 10,
      sound: false, vibration: true, respectQuietHours: true };
    const schedule = { startDate: "2026-12-13", times: ["08:00"], repeat: "daily", zone: "UTC",
      days: [], monthDay: 1, intervalDays: 1, alertPolicy };
    const entries = [
      { id: "fixture-reminder", kind: "reminder", title: "Fixture", enabled: true, schedule },
      { id: "fixture-done", kind: "occurrence", reminderId: "fixture-reminder",
        at: Date.parse("2026-12-13T08:00:00Z"), state: "done", updatedAt: 200 },
      { id: "preference:quietHours", kind: "assignment", organizerFeature: "navigationPreference",
        preferenceId: "quietHours", value: { enabled: true, start: "23:00", end: "07:00" } },
    ];
    const backup = await createVerifiedBackup({ ...countsSeed, organizer: { schemaVersion: 1, entities: entries } });
    const restored = await inspectBackup(backup.json);
    expect(restored.integrity).toBe("verified");
    for (const entry of entries) {
      expect(restored.payload.organizer.entities).toContainEqual(expect.objectContaining(entry));
    }
  });

  it("retains a Focus contribution and its operation identifier in a verified archive", async () => {
    const session = { id: "focus:fixture", kind: "assignment", organizerFeature: "focusSession",
      title: "Fixture focus", focusMode: "pomodoro", focusSeconds: 1500, focusNatural: true,
      focusTarget: { kind: "habit", id: "habit-fixture", title: "Fixture habit" },
      habitId: "habit-fixture", habitDate: "2026-11-19", habitPeriod: "fixture-period" };
    const archive = await createVerifiedBackup({ ...countsSeed, organizer: {
      ...countsSeed.organizer, entities: [...countsSeed.organizer.entities, session],
    } });
    const checked = await inspectBackup(archive.json);
    expect(checked.integrity).toBe("verified");
    expect(checked.payload.organizer.entities).toContainEqual(expect.objectContaining(session));
  });
  it("verifies and imports habit policy, archive status, pauses and dated marks through the existing format", async () => {
    const habitId = "habit-fixture";
    const policy = { startsOn: "2026-11-24", type: "count", target: 10, unit: "страниц", cadence: "daily",
      weekdays: [], frequency: 1, reminder: "18:30", active: true };
    const entities = [
      { id: "habit:" + habitId, kind: "assignment", organizerFeature: "habit", habitId, title: "Фиктивное чтение", habitArchived: true },
      { id: "habit-policy:" + habitId + ":2026-11-24", kind: "assignment", organizerFeature: "habitPolicy", habitId,
        habitDate: "2026-11-24", habitPolicy: policy },
      { id: "habit-policy:" + habitId + ":2026-11-26", kind: "assignment", organizerFeature: "habitPolicy", habitId,
        habitDate: "2026-11-26", habitPolicy: { ...policy, active: false } },
      { id: "habit-mark:" + habitId + ":2026-11-25", kind: "assignment", organizerFeature: "habitMark", habitId,
        habitDate: "2026-11-25", habitMark: { result: "recorded", amount: 12, comment: "Тест", policy } },
    ];
    const backup = await createVerifiedBackup({ ...countsSeed, organizer: { schemaVersion: 1, entities: entities.map((item, index) => ({ ...item, updatedAt: index + 100 })) } });
    const verified = await inspectBackup(backup.json);
    expect(verified.integrity).toBe("verified");
    const { OrganizerRepository } = await import("../organizer/repository");
    const { readHabits } = await import("../organizer/habitsRepository");
    const storage = new Map<string, string>();
    const repo = new OrganizerRepository({ getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value) }, "test-device");
    repo.import(verified.payload.organizer);
    repo.import({ schemaVersion: 1, entities: [] });
    const [habit] = readHabits(repo);
    expect(habit.archived).toBe(true);
    expect(habit.revisions.map(item => item.policy.active)).toEqual([true, false]);
    expect(habit.marks.get("2026-11-25")).toMatchObject({ amount: 12, comment: "Тест" });
  });
  it("rejects modified bytes and changed declared record counts", async () => {
    const backup = await createVerifiedBackup(countsSeed);
    await expect(inspectBackup(backup.json.replace("Fixture task", "Changed task"))).rejects.toThrow(/контрольная сумма/i);
    const changed = JSON.parse(backup.json) as Record<string, any>;
    changed.backup.counts.tasks = 99;
    const unsigned = { ...changed }; delete unsigned.integrity;
    const { canonicalJson, sha256Hex } = await import("./backupFormat");
    changed.integrity.sha256 = await sha256Hex(canonicalJson(unsigned));
    await expect(inspectBackup(JSON.stringify(changed))).rejects.toThrow(/состав записей/i);
  });

  it("accepts the existing formatVersion 2 export without integrity or notification setting", async () => {
    const legacy = { app: "Сегодня", formatVersion: 2, version: "1.0.8", exportedAt: "2026-11-18T12:00:00.000Z",
      state: { tasks: [{ id: "legacy-task", title: "Fixture legacy" }], tombstones: {}, ui: { theme: "light" } },
      organizer: { schemaVersion: 1, entities: [] }, meta: { deviceId: "fake-device" } };
    const result = await inspectBackup(JSON.stringify(legacy));
    expect(result.integrity).toBe("legacy-unhashed");
    expect(result.warnings.join(" ")).toMatch(/уведомлений/i);
    expect(result.payload.state.tasks).toHaveLength(1);
  });

  it("rejects duplicate task identities before offering a restore", async () => {
    await expect(createVerifiedBackup({ ...countsSeed, tasks: [
      { id: "same", title: "A" }, { id: "same", title: "B" },
    ] })).rejects.toThrow(/идентификатор задачи/i);
  });
});
