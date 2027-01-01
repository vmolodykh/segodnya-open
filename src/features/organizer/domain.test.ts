import { describe, expect, it } from "vitest";
import { emptyOrganizer, mergeOrganizer, parseOrganizer, patchEntity, restoreLegacyNotes, wireOrganizer } from "./domain";
import { sameRtdbValue } from "../../core/sync/rtdbStateEquality";

describe("Organizer compatibility and conflicts", () => {
  it("accepts RTDB empty arrays being omitted and rejects unknown schema", () => {
    expect(parseOrganizer({ schemaVersion: 1 })).toEqual(emptyOrganizer());
    expect(() => parseOrganizer({ schemaVersion: 2 })).toThrow();
  });
  it("merges different fields and stabilizes without new metadata", () => {
    const base = patchEntity(emptyOrganizer(), "n", "note", { title: "A", body: "B" }, "a", 1);
    const a = patchEntity(base, "n", "note", { title: "new" }, "a", 2);
    const b = patchEntity(base, "n", "note", { body: "text" }, "b", 3);
    const merged = mergeOrganizer(a, b);
    expect(merged.entities[0]).toMatchObject({ title: "new", body: "text" });
    expect(sameRtdbValue(merged, mergeOrganizer(merged, merged))).toBe(true);
  });
  it("preserves both concurrently edited note texts in one deterministic conflict copy", () => {
    const base = patchEntity(emptyOrganizer(), "n", "note", { title: "A", body: "B" }, "a", 1);
    const a = patchEntity(base, "n", "note", { body: "left" }, "a", 2);
    const b = patchEntity(base, "n", "note", { body: "right" }, "b", 2);
    const merged = mergeOrganizer(a, b);
    expect(merged.entities.map((note) => note.body).sort()).toEqual(["left", "right"]);
    expect(mergeOrganizer(b, a)).toEqual(merged);
    expect(mergeOrganizer(merged, merged)).toEqual(merged);
  });
  it("soft deletion and explicit restoration keep records", () => {
    const initial = patchEntity(emptyOrganizer(), "c", "category", { title: "Work" }, "a", 1);
    const deleted = patchEntity(initial, "c", "category", { deletedAt: 2 }, "a", 2);
    expect(mergeOrganizer(initial, deleted).entities[0].deletedAt).toBe(2);
    const restored = patchEntity(deleted, "c", "category", { deletedAt: 0 }, "a", 3);
    expect(mergeOrganizer(deleted, restored).entities[0].deletedAt).toBe(0);
  });
  it("keeps a deleted category tombstoned against a stale client while preserving its tasks", () => {
    const category = patchEntity(emptyOrganizer(), "c", "category", { title: "Work", deletedAt: 0 }, "a", 1);
    const assignment = patchEntity(category, "assignment:task", "assignment", { taskId: "task", categoryId: "c", deletedAt: 0 }, "a", 2);
    const deletedCategory = patchEntity(assignment, "c", "category", { deletedAt: 10 }, "a", 10);
    const unassigned = patchEntity(deletedCategory, "assignment:task", "assignment", { categoryId: "", deletedAt: 0 }, "a", 11);
    const stale = patchEntity(category, "c", "category", { title: "Old client update" }, "old", 100);
    const merged = mergeOrganizer(unassigned, stale);
    expect(merged.entities.find((item) => item.id === "c")?.deletedAt).toBe(10);
    expect(merged.entities.find((item) => item.id === "assignment:task")).toMatchObject({ taskId: "task", categoryId: "" });
  });
  it("restores 1.0.0 archived and trashed notes once while preserving 1.0.1 tombstones", () => {
    let state = patchEntity(emptyOrganizer(), "archive", "note", { title: "Archive", body: "kept", archived: true }, "old", 10);
    state = patchEntity(state, "trash", "note", { title: "Trash", body: "kept too", deletedAt: 11 }, "old", 11);
    state = patchEntity(state, "new-deletion", "note", { title: "Deleted", deletedAt: 12, notesUiVersion: 1 }, "new", 12);
    const migrated = restoreLegacyNotes(state, "upgrade");
    expect(migrated.entities.find((note) => note.id === "archive")).toMatchObject({ archived: false, deletedAt: 0, notesUiVersion: 1 });
    expect(migrated.entities.find((note) => note.id === "trash")).toMatchObject({ archived: false, deletedAt: 0, notesUiVersion: 1 });
    expect(migrated.entities.find((note) => note.id === "new-deletion")?.deletedAt).toBe(12);
    expect(restoreLegacyNotes(migrated, "upgrade")).toEqual(migrated);
  });
  it("does not let a 1.0.0 client undo 1.0.1 archive restoration or permanent deletion", () => {
    let old = patchEntity(emptyOrganizer(), "note", "note", { title: "Legacy", body: "kept" }, "old", 1);
    old = patchEntity(old, "note", "note", { archived: true }, "old", 2);
    const restored = restoreLegacyNotes(old, "new");
    const deleted = patchEntity(restored, "note", "note", { archived: false, deletedAt: 20, notesUiVersion: 1 }, "new", 20);
    const staleOldClient = patchEntity(old, "note", "note", { archived: false, deletedAt: 0 }, "old", 100);
    const merged = mergeOrganizer(deleted, staleOldClient).entities.find((item) => item.id === "note");
    expect(merged).toMatchObject({ notesUiVersion: 1, archived: false, deletedAt: 20 });
  });
  it("separates wire collections so a reminder sender need not fetch note contents", () => {
    const state = patchEntity(patchEntity(emptyOrganizer(), "n", "note", { body: "Private note" }, "a", 1), "r", "reminder", { title: "Reminder", schedule: { repeat: "daily", startDate: "2026-01-01", times: ["08:00"], zone: "UTC" } }, "a", 2);
    const wire = wireOrganizer(state);
    expect(wire.collections.notes).toHaveLength(1); expect(wire.collections.reminders).toHaveLength(1);
    expect(parseOrganizer(wire).entities).toEqual(state.entities);
  });
  it("keeps notification projection stable when reminder presentation order changes", () => {
    const schedule = { repeat: "daily", startDate: "2026-01-01", times: ["08:00"], zone: "UTC" };
    const initial = patchEntity(emptyOrganizer(), "r", "reminder", { title: "Reminder", schedule, enabled: true, manualOrder: 0 }, "a", 10);
    const before = wireOrganizer(initial, 4);
    const moved = patchEntity(initial, "r", "reminder", { manualOrder: 1 }, "a", 20);
    const after = wireOrganizer(moved, 5, before.notificationProjection);
    expect(after.notificationProjection).toEqual(before.notificationProjection);
    expect(after.collections.reminders[0].manualOrder).toBe(1);
  });
  it("syncs calendar events and projects their independent reminders without changing the event collection", () => {
    const event = patchEntity(emptyOrganizer(), "calendar:event-1", "assignment", {
      organizerFeature: "calendarEvent", calendarEventId: "event-1",
      title: "Установка дверей", startDate: "2026-11-16", endDate: "2026-11-17", allDay: false,
      startTime: "10:00", endTime: "12:00", zone: "Asia/Novosibirsk", allDayNotifyTime: "09:00",
      location: "Объект", note: "Подъезд 2", color: "#588263", reminderOffsetsMinutes: [1440, 15], deletedAt: 0,
    }, "device-a", 10);
    const wire = wireOrganizer(event, 1);
    expect(Object.keys(wire.collections).sort()).toEqual(["assignments", "categories", "notes", "occurrences", "reminders"]);
    expect(wire.collections.assignments).toHaveLength(1);
    expect(wire.notificationProjection.reminders.map((reminder) => reminder.id)).toEqual(["calendar:event-1:15", "calendar:event-1:1440"]);
    expect(parseOrganizer(wire).entities).toEqual(event.entities);
    const deleted = patchEntity(event, "calendar:event-1", "assignment", { deletedAt: 20 }, "device-a", 20);
    expect(wireOrganizer(deleted, 2).notificationProjection.reminders).toEqual([]);
    expect(() => patchEntity(emptyOrganizer(), "bad", "assignment", { organizerFeature: "calendarEvent",
      title: "bad", startDate: "2026-02-30", endDate: "2026-02-30", allDay: true, zone: "UTC",
    }, "device-a", 10)).toThrow();
  });
  it("migrates the released 1.0.7 event and preference collections into 1.0.6-safe assignments", () => {
    const legacy = parseOrganizer({ schemaVersion: 1, revision: 4, collections: {
      categories: [], assignments: [], notes: [], reminders: [], occurrences: [],
      calendarEvents: [{ id: "event-x", kind: "calendarEvent", title: "Old event", startDate: "2026-11-16", endDate: "2026-11-16", allDay: true, zone: "UTC", allDayNotifyTime: "09:00", color: "#5873a1", reminderOffsetsMinutes: [15], deletedAt: 0 }],
      preferences: [{ id: "navigation:mobile", kind: "preference", value: ["today", "all"] }],
    } });
    const wire = wireOrganizer(legacy, 5);
    expect(wire.collections.assignments).toHaveLength(2);
    expect(wire.collections.assignments.map((item) => item.organizerFeature).sort()).toEqual(["calendarEvent", "navigationPreference"]);
    expect(wire.notificationProjection.reminders.map((item) => item.id)).toEqual(["calendar:event-x:15"]);
    // The 1.0.6 writer only reconstructs these five known collections. Tagged
    // assignments therefore survive a complete old-client read/write cycle.
    const roundTrip = parseOrganizer({ schemaVersion: 1, collections: wire.collections });
    expect(roundTrip.entities).toEqual(legacy.entities);
    expect(mergeOrganizer(emptyOrganizer(), legacy).entities).toEqual(expect.arrayContaining(legacy.entities));
  });
});

it("keeps legacy Focus null and RTDB deletion metadata stable across clients", () => {
  const clock = { clock: 10, deviceId: "phone", baseRevision: 1 };
  const legacy = parseOrganizer({ schemaVersion: 1, entities: [
    { id: "focus:test", kind: "assignment", organizerFeature: "focusSession", updatedAt: 10,
      fieldClocks: { focusTarget: clock }, focusTarget: null, focusSeconds: 60 },
  ] });
  const wire = parseOrganizer({ schemaVersion: 1, entities: [
    { ...legacy.entities[0], focusTarget: undefined, deletedFields: { focusTarget: clock } },
  ] });
  const merged = mergeOrganizer(legacy, wire);
  expect(merged.entities[0]).not.toHaveProperty("focusTarget");
  expect(merged.entities[0].deletedFields?.focusTarget).toEqual(clock);
  expect(mergeOrganizer(wire, merged)).toEqual(mergeOrganizer(merged, legacy));
  const next = patchEntity(merged, "focus:test", "assignment", { focusTarget: { id: "fictional-task" } }, "web", 20);
  expect(mergeOrganizer(next, merged).entities[0].focusTarget).toEqual({ id: "fictional-task" });
  const removed = patchEntity(next, "focus:test", "assignment", { focusTarget: null }, "web", 30);
  expect(mergeOrganizer(next, removed).entities[0]).not.toHaveProperty("focusTarget");
});

it("merges a reminder action as a unit and keeps completed occurrences terminal", () => {
  const initial = patchEntity(emptyOrganizer(), "occurrence:test:100", "occurrence", {
    at: 100, state: "snoozed", snoozeUntil: 500, notificationActionAt: 200,
  }, "phone", 200, 200);
  const staleReschedule = patchEntity(initial, "occurrence:test:100", "occurrence", { snoozeUntil: 900 }, "old-client", 300);
  const merged = mergeOrganizer(staleReschedule, initial);
  expect(merged.entities[0]).toMatchObject({ snoozeUntil: 500, notificationActionAt: 200 });
  expect(mergeOrganizer(initial, staleReschedule)).toEqual(merged);
  const done = patchEntity(initial, "occurrence:test:100", "occurrence", {
    state: "done", snoozeUntil: 0, notificationActionAt: 250,
  }, "web", 250, 250);
  expect(mergeOrganizer(staleReschedule, done).entities[0]).toMatchObject({ state: "done", snoozeUntil: 0 });
});

it("does not confuse a legacy record that predates a field with an explicit removal", () => {
  const initial = patchEntity(emptyOrganizer(), "focus:legacy", "assignment", { focusTarget: { id: "fictional-task" } }, "a", 10);
  const legacy = parseOrganizer({ schemaVersion: 1, entities: [{ id: "focus:legacy", kind: "assignment", updatedAt: 20 }] });
  expect(mergeOrganizer(legacy, initial).entities[0].focusTarget).toEqual({ id: "fictional-task" });
  const removed = patchEntity(initial, "focus:legacy", "assignment", { focusTarget: null }, "a", 30);
  expect(mergeOrganizer(legacy, removed).entities[0]).not.toHaveProperty("focusTarget");
});
