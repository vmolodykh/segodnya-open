import { habitReminderPayload } from "./habitReminders";
import { describe, expect, it } from "vitest";
import { emptyOrganizer, mergeOrganizer, parseOrganizer, wireOrganizer, patchEntity } from "./domain";
import { localDay, habitPolicySchema, rulesOn, scheduledOn, statusOn, summarizeHabit, type HabitMark, type HabitPolicy } from "./habitSchedule";
import { readHabits } from "./habitsRepository";

const policy: HabitPolicy = { startsOn: "2026-11-23", type: "check", target: null, unit: "", cadence: "daily",
  weekdays: [], frequency: 1, reminder: null, active: true };
const mark: HabitMark = { result: "recorded", amount: null, comment: "" };
describe("Habit calendar", () => {
  it("uses calendar days rather than elapsed local hours for interval schedules", () => {
    const interval: HabitPolicy = { ...policy, startsOn: "2026-10-24", cadence: "interval", frequency: 2 };
    expect(scheduledOn(interval, "2026-10-26")).toBe(true);
    expect(scheduledOn(interval, "2026-10-27")).toBe(false);
    expect(scheduledOn({ ...policy, cadence: "weekdays" }, "2026-11-28")).toBe(false);
    expect(scheduledOn({ ...policy, cadence: "weekends" }, "2026-11-28")).toBe(true);
    expect(scheduledOn({ ...policy, cadence: "selected", weekdays: [1,3,5] }, "2026-11-27")).toBe(true);
  });
  it("keeps historic targets and explicit abstinence separate from unmarked days", () => {
    const old: HabitPolicy = { ...policy, type: "count", target: 3 };
    const changed: HabitPolicy = { ...old, target: 5 };
    const history = [{ effectiveOn: policy.startsOn, policy: old }, { effectiveOn: "2026-11-25", policy: changed }];
    expect(statusOn(rulesOn(history, "2026-11-24"), "2026-11-24", "2026-11-26", { ...mark, amount: 3 })).toBe("done");
    expect(statusOn(rulesOn(history, "2026-11-25"), "2026-11-25", "2026-11-26", { ...mark, amount: 3 })).toBe("partial");
    expect(statusOn({ ...policy, type: "limit", target: 0 }, "2026-11-24", "2026-11-26")).toBe("unmarked");
    expect(statusOn({ ...policy, type: "limit", target: 0 }, "2026-11-24", "2026-11-26", { ...mark, amount: 0 })).toBe("done");
  });
  it("counts a flexible weekly target once and excludes future marks", () => {
    const revisions = [{ effectiveOn: policy.startsOn, policy: { ...policy, cadence: "weekly" as const, frequency: 3 } }];
    const marks = new Map([["2026-11-23", mark], ["2026-11-25", mark], ["2026-11-28", mark]]);
    expect(summarizeHabit(revisions, marks, "2026-11-23", "2026-11-29", "2026-11-27"))
      .toMatchObject({ planned: 3, done: 2, successes: 2, marked: 2 });
  });
  it("parses optional keys stripped by Firebase", () => {
    expect(habitPolicySchema.parse({ startsOn: policy.startsOn, type: "limit", cadence: "daily", frequency: 1, active: true }))
      .toMatchObject({ target: null, reminder: null, weekdays: [] });
  });
  it("combines offline marks for different dates and round-trips them as stable assignments", () => {
    let base = patchEntity(emptyOrganizer(), "habit:h", "assignment", { organizerFeature: "habit", habitId: "h", title: "Чтение" }, "a", 1);
    base = patchEntity(base, "habit-policy:h:2026-11-23", "assignment", { organizerFeature: "habitPolicy", habitId: "h",
      habitDate: "2026-11-23", habitPolicy: policy }, "a", 2);
    const create = (date: string, device: string) => patchEntity(base, `habit-mark:h:${date}`, "assignment",
      { organizerFeature: "habitMark", habitId: "h", habitDate: date, habitMark: mark }, device, 3);
    const merged = mergeOrganizer(create("2026-11-23", "a"), create("2026-11-24", "b"));
    const restored = parseOrganizer(wireOrganizer(merged));
    expect([...readHabits({ entities: () => restored.entities })[0].marks.keys()].sort()).toEqual(["2026-11-23", "2026-11-24"]);
  });
});


describe("Habit reminder projection", () => {
  it("uses existing weekly triggers and suppresses confirmations", () => {
    const now = new Date(2026, 10, 27, 12);
    let state = patchEntity(emptyOrganizer(), "habit:h", "assignment", { organizerFeature: "habit", habitId: "h", title: "Чтение" }, "a", 1);
    const revision = { organizerFeature: "habitPolicy", habitId: "h", habitDate: "2026-11-23",
      habitPolicy: { ...policy, cadence: "selected", weekdays: [1, 3, 5], reminder: "18:00" } };
    state = patchEntity(state, "habit-policy:h:2026-11-23", "assignment", revision, "a", 2);
    expect(habitReminderPayload(state, now, "UTC")[0].schedule).toMatchObject({ repeat: "weekly", days: [1,3,5] });
    state = patchEntity(state, "habit-mark:h:2026-11-27", "assignment", { organizerFeature: "habitMark", habitId: "h",
      habitDate: "2026-11-27", habitMark: mark }, "a", 3);
    expect(habitReminderPayload(state, now, "UTC")[0].occurrences).toMatchObject([{ at: Date.parse("2026-11-27T18:00:00Z"), state: "done" }]);
    state = patchEntity(state, "habit-policy:h:2026-11-27", "assignment", { ...revision, habitDate: "2026-11-27",
      habitPolicy: { ...revision.habitPolicy, active: false } }, "a", 4);
    expect(habitReminderPayload(state, now, "UTC")).toEqual([]);
  });
});

it("imports a native habit action for its original local calendar date without inventing amounts", async () => {
  const { OrganizerRepository } = await import("./repository");
  const storage = new Map<string, string>();
  const repo = new OrganizerRepository({ getItem: key => storage.get(key) ?? null, setItem: (key, value) => void storage.set(key, value) }, "device");
  const today = localDay();
  for (const [id, type, target] of [["check-id", "check", null], ["count-id", "count", 10]] as const) {
    repo.patchMany([
      { id: "habit:" + id, kind: "assignment", values: { organizerFeature: "habit", habitId: id, title: "Тест" } },
      { id: "habit-policy:" + id + ":" + today, kind: "assignment", values: {
        organizerFeature: "habitPolicy", habitId: id, habitDate: today, habitPolicy: { ...policy, startsOn: today, type, target, reminder: "08:00" },
      } },
    ]);
    const action = { scope: "guest", id: "habit:" + id, habitDay: today, at: Date.now() - 60_000,
      state: "done" as const, snoozeUntil: 0, recordedAt: Date.now() + 200 };
    expect(repo.applyNotificationAction(action)).toBe(true);
    expect(repo.applyNotificationAction(action)).toBe(true);
  }
  const habits = readHabits(repo);
  expect(habits.find(item => item.id === "check-id")?.marks.get(today)).toMatchObject({ result: "recorded", amount: null });
  expect(habits.find(item => item.id === "count-id")?.marks.size).toBe(0);
});

it("commits a native mark once while preserving unrelated Firebase wire data", async () => {
  const { applyQueuedHabitMarks } = await import("./backgroundHabitSync");
  const today = "2026-11-27";
  let base = patchEntity(emptyOrganizer(), "habit:h", "assignment", { organizerFeature: "habit", habitId: "h" }, "a", 1);
  base = patchEntity(base, "habit-policy:h:" + today, "assignment", { organizerFeature: "habitPolicy",
    habitId: "h", habitDate: today, habitPolicy: { ...policy, startsOn: today } }, "a", 2);
  const wire = { ...wireOrganizer(base, 4), futureField: { keep: true } };
  const action = { key: "receipt", id: "habit:h", habitDay: today, at: 100, state: "done" as const, snoozeUntil: 0, recordedAt: 200 };
  const { replacement: first, acknowledged } = applyQueuedHabitMarks(wire, [action], today);
  expect(acknowledged).toEqual(["receipt"]);
  expect(first).toMatchObject({ revision: 5, futureField: { keep: true }, notificationProjection: wire.notificationProjection });
  expect(first?.collections.assignments.slice(0, 2)).toEqual(wire.collections.assignments);
  expect(parseOrganizer(first).entities.find(item => item.id === "habit-mark:h:" + today)?.fieldClocks?.habitMark?.clock).toBe(200);
  expect(applyQueuedHabitMarks(first, [action], today)).toEqual({ replacement: null, acknowledged: ["receipt"] });
  const archived = patchEntity(base, "habit:h", "assignment", { habitArchived: true }, "web", 300);
  expect(applyQueuedHabitMarks(wireOrganizer(archived, 5), [action], today)).toEqual({ replacement: null, acknowledged: ["receipt"] });
  expect(applyQueuedHabitMarks(wireOrganizer(emptyOrganizer()), [action], today)).toEqual({ replacement: null, acknowledged: [] });
});

describe("Restarting habit tracking", () => {
  const day = "2026-11-27";
  async function fixture() {
    const { OrganizerRepository } = await import("./repository");
    const { saveHabit, saveHabitMark } = await import("./habitsRepository");
    const storage = new Map<string, string>();
    const repo = new OrganizerRepository({ getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value); } }, "restart-test");
    for (const id of ["a", "b"]) {
      saveHabit(repo, { id, title: id, purpose: "", cue: "", description: "", order: 0, archived: false },
        { effectiveOn: policy.startsOn, policy: { ...policy, reminder: "18:00" } });
      saveHabitMark(repo, id, day, mark);
    }
    return { repo, storage };
  }

  it("retains old marks even when a second mark uses the same date", async () => {
    const { repo } = await fixture();
    const { restartHabits, saveHabitMark } = await import("./habitsRepository");
    await restartHabits(repo, ["a"], day, false);
    const [after, untouched] = readHabits(repo);
    expect(after.marks.size).toBe(0);
    expect(after.history.get("")?.has(day)).toBe(true);
    expect(untouched.marks.has(day)).toBe(true);
    expect(after.revisions[0].policy.reminder).toBe("18:00");
    expect(() => saveHabitMark(repo, "a", day, mark)).toThrow("Период");
    saveHabitMark(repo, "a", day, mark, after.periods[0].id);
    expect(readHabits(repo)[0].marks.has(day)).toBe(true);
    await restartHabits(repo, ["a"], day, false);
    const [second] = readHabits(repo);
    expect(second.marks.size).toBe(0);
    expect(second.history.get(after.periods[0].id)?.has(day)).toBe(true);
  });

  it("verifies the backup and suppresses later legacy writes to retired marks", async () => {
    const { repo, storage } = await fixture();
    const { restartHabits } = await import("./habitsRepository");
    const legacy = repo.snapshot();
    await restartHabits(repo, ["a", "b"], day, true);
    const [backup] = JSON.parse(storage.get("segodnya_organizer_v1:guest:backups")!);
    expect(readHabits({ entities: () => parseOrganizer(backup.state).entities }).every(habit => habit.marks.has(day))).toBe(true);
    const stale = patchEntity(legacy, "habit-mark:a:" + day, "assignment",
      { habitMark: { ...mark, comment: "Офлайн" }, deletedAt: 0 }, "old-client", Date.now() + 60000);
    for (const merged of [mergeOrganizer(stale, repo.snapshot()), mergeOrganizer(repo.snapshot(), stale)]) {
      const readback = parseOrganizer(wireOrganizer(merged));
      expect(readHabits({ entities: () => readback.entities }).every(habit => habit.history.size === 1 && !habit.marks.size)).toBe(true);
      expect(readback.entities.find(item => item.id === "habit-mark:a:" + day)?.habitMark).toBeUndefined();
      expect(mergeOrganizer(readback, readback)).toEqual(readback);
    }
  });

  it("acknowledges stale notification actions and applies a current action once", async () => {
    const { repo } = await fixture();
    const { restartHabits, habitReminderId } = await import("./habitsRepository");
    const { applyQueuedHabitMarks } = await import("./backgroundHabitSync");
    await restartHabits(repo, ["a"], day, false);
    const before = wireOrganizer(repo.snapshot(), 1);
    const old = { key: "stale", id: "habit:a", habitDay: day, at: 100, state: "done" as const, snoozeUntil: 0, recordedAt: Date.now() };
    expect(applyQueuedHabitMarks(before, [old], day)).toEqual({ replacement: null, acknowledged: ["stale"] });
    const action = { ...old, key: "current", id: habitReminderId(readHabits(repo)[0]) };
    const result = applyQueuedHabitMarks(before, [action], day);
    expect(result.acknowledged).toEqual(["current"]);
    expect(readHabits({ entities: () => parseOrganizer(result.replacement).entities })[0].marks.has(day)).toBe(true);
    expect(applyQueuedHabitMarks(result.replacement, [action], day)).toEqual({ replacement: null, acknowledged: ["current"] });
  });
});
