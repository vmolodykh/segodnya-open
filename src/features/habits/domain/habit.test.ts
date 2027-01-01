import { describe, expect, it } from "vitest";
import { addLocalDays, habitCurrentStreak, habitEntrySucceeded, habitParametersForDate, habitWeeklyTargetMet, isHabitScheduledOn, transitionHabitSchedule, type Habit, type HabitEntry } from "./habit";

const habit: Habit = { id: "h", title: "Читать", description: "", type: "count", targetValue: 10, unit: "стр.", schedule: { mode: "weekdays" }, scheduleHistory: [], goalId: null, areaId: null, status: "active", pausedUntil: null, timeOfDay: null, order: 1, userId: null, deviceId: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", deletedAt: null, version: 1 };

describe("habit calendar rules", () => {
  it("uses Monday-based weekdays and handles date arithmetic", () => {
    expect(isHabitScheduledOn(habit, "2026-09-28")).toBe(true);
    expect(isHabitScheduledOn(habit, "2026-09-27")).toBe(false);
    expect(addLocalDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(addLocalDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("keeps a weekday streak across unscheduled weekends", () => {
    const entries = ["2026-09-28", "2026-09-25"].map((date, index) => ({
      id: String(index), habitId: habit.id, localDate: date as HabitEntry["localDate"], value: 10, status: "completed" as const,
      note: "", userId: null, deviceId: null, createdAt: date, updatedAt: date, deletedAt: null, version: 1,
    }));
    expect(habitCurrentStreak(habit, entries, "2026-09-28")).toBe(2);
  });

  it("keeps the previous streak during an unmarked scheduled day", () => {
    const entry: HabitEntry = { id: "1", habitId: habit.id, localDate: "2026-09-25", value: 10, status: "completed", note: "", userId: null, deviceId: null, createdAt: "", updatedAt: "", deletedAt: null, version: 1 };
    expect(habitCurrentStreak(habit, [entry], "2026-09-28")).toBe(1);
  });

  it("measures X-per-week streaks by completed weeks", () => {
    const weekly: Habit = { ...habit, schedule: { mode: "xPerWeek", weeklyTarget: 2 } };
    const entries: HabitEntry[] = ["2026-09-14", "2026-09-16", "2026-09-21", "2026-09-23"].map((date, index) => ({
      id: String(index), habitId: weekly.id, localDate: date as HabitEntry["localDate"], value: 10, status: "completed",
      note: "", userId: null, deviceId: null, createdAt: date, updatedAt: date, deletedAt: null, version: 1,
    }));
    expect(habitCurrentStreak(weekly, entries, "2026-09-28")).toBe(2);
  });

  it("supports selected weekdays and custom day and week intervals", () => {
    const selectedDays: Habit = { ...habit, schedule: { mode: "selectedWeekdays", weekdays: [0, 2] } };
    expect(isHabitScheduledOn(selectedDays, "2026-09-28")).toBe(true);
    expect(isHabitScheduledOn(selectedDays, "2026-09-29")).toBe(false);
    expect(isHabitScheduledOn(selectedDays, "2026-09-30")).toBe(true);

    const everyThirdDay: Habit = { ...habit, schedule: { mode: "custom", interval: 3, intervalUnit: "day", anchorDate: "2026-09-28" } };
    expect(isHabitScheduledOn(everyThirdDay, "2026-09-28")).toBe(true);
    expect(isHabitScheduledOn(everyThirdDay, "2026-09-30")).toBe(false);
    expect(isHabitScheduledOn(everyThirdDay, "2026-10-01")).toBe(true);

    const everyOtherWeek: Habit = { ...habit, schedule: { mode: "custom", interval: 2, intervalUnit: "week", anchorDate: "2026-09-28" } };
    expect(isHabitScheduledOn(everyOtherWeek, "2026-10-05")).toBe(false);
    expect(isHabitScheduledOn(everyOtherWeek, "2026-10-12")).toBe(true);
  });

  it("keeps pause and resume dates in schedule history without rewriting prior days", () => {
    const withHistory: Habit = {
      ...habit,
      createdAt: "2026-09-01T12:00:00.000Z",
      scheduleHistory: [{ from: "2026-09-01", through: null, status: "active", schedule: habit.schedule }],
    };
    const pausedHistory = transitionHabitSchedule(withHistory, "paused", habit.schedule, "2026-09-28");
    const paused = { ...withHistory, status: "paused" as const, scheduleHistory: pausedHistory };
    expect(isHabitScheduledOn(paused, "2026-09-25")).toBe(true);
    expect(isHabitScheduledOn(paused, "2026-09-28")).toBe(false);
    expect(isHabitScheduledOn(paused, "2026-09-29")).toBe(false);

    const resumedHistory = transitionHabitSchedule(paused, "active", habit.schedule, "2026-10-05");
    const resumed = { ...paused, status: "active" as const, scheduleHistory: resumedHistory };
    expect(isHabitScheduledOn(resumed, "2026-09-27")).toBe(false);
    expect(isHabitScheduledOn(resumed, "2026-09-28")).toBe(false);
    expect(isHabitScheduledOn(resumed, "2026-10-05")).toBe(true);
    expect(resumedHistory).toEqual([
      { from: "2026-09-01", through: "2026-09-27", status: "active", schedule: habit.schedule, habitType: "count", targetValue: 10, unit: "стр." },
      { from: "2026-09-28", through: "2026-10-04", status: "paused", schedule: habit.schedule, habitType: "count", targetValue: 10, unit: "стр." },
      { from: "2026-10-05", through: null, status: "active", schedule: habit.schedule, habitType: "count", targetValue: 10, unit: "стр." },
    ]);
  });

  it("preserves old completion rules when habit parameters change", () => {
    const oldEntry: HabitEntry = { id: "old", habitId: habit.id, localDate: "2026-09-28", value: 3, status: "completed", note: "", userId: null, deviceId: null, createdAt: "", updatedAt: "", deletedAt: null, version: 1 };
    const changedHistory = transitionHabitSchedule({ ...habit, targetValue: 3 }, "active", habit.schedule, "2026-09-29", { type: "count", targetValue: 5, unit: "стр." });
    const changed: Habit = { ...habit, targetValue: 5, scheduleHistory: changedHistory };
    const newEntry = { ...oldEntry, id: "new", localDate: "2026-09-29" as HabitEntry["localDate"] };
    expect(habitEntrySucceeded(changed, oldEntry)).toBe(true);
    expect(habitEntrySucceeded(changed, newEntry)).toBe(false);
  });
  it("uses the historical X-per-week target instead of rewriting earlier weeks", () => {
    const weekly: Habit = {
      ...habit,
      schedule: { mode: "xPerWeek", weeklyTarget: 3 },
      scheduleHistory: [
        { from: "2026-09-01", through: "2026-09-20", status: "active", schedule: { mode: "xPerWeek", weeklyTarget: 2 }, habitType: "count", targetValue: 10, unit: "стр." },
        { from: "2026-09-21", through: null, status: "active", schedule: { mode: "xPerWeek", weeklyTarget: 3 }, habitType: "count", targetValue: 10, unit: "стр." },
      ],
    };
    const dates = ["2026-09-14", "2026-09-16", "2026-09-21", "2026-09-23", "2026-09-25"];
    const entries: HabitEntry[] = dates.map((date, index) => ({
      id: String(index), habitId: weekly.id, localDate: date as HabitEntry["localDate"], value: 10, status: "completed",
      note: "", userId: null, deviceId: null, createdAt: date, updatedAt: date, deletedAt: null, version: 1,
    }));
    expect(habitWeeklyTargetMet(weekly, entries, "2026-09-14")).toBe(true);
    expect(habitWeeklyTargetMet(weekly, entries, "2026-09-21")).toBe(true);
    expect(habitCurrentStreak(weekly, entries, "2026-09-28")).toBe(2);
  });

  it("uses historical type, target and unit for backdated entries", () => {
    const changed: Habit = {
      ...habit,
      type: "duration", targetValue: 30, unit: "мин", schedule: { mode: "daily" },
      scheduleHistory: [
        { from: "2026-09-01", through: "2026-09-20", status: "active", schedule: { mode: "daily" }, habitType: "count", targetValue: 3, unit: "стр." },
        { from: "2026-09-21", through: null, status: "active", schedule: { mode: "daily" }, habitType: "duration", targetValue: 30, unit: "мин" },
      ],
    };
    expect(habitParametersForDate(changed, "2026-09-18")).toMatchObject({ type: "count", targetValue: 3, unit: "стр." });
    expect(habitParametersForDate(changed, "2026-09-25")).toMatchObject({ type: "duration", targetValue: 30, unit: "мин" });
  });

  it("runs monthly custom habits on the last valid day when the anchor day is missing", () => {
    const monthEnd: Habit = { ...habit, schedule: { mode: "custom", interval: 1, intervalUnit: "month", anchorDate: "2026-01-31" } };
    expect(isHabitScheduledOn(monthEnd, "2026-02-27")).toBe(false);
    expect(isHabitScheduledOn(monthEnd, "2026-02-28")).toBe(true);
    expect(isHabitScheduledOn(monthEnd, "2026-03-31")).toBe(true);
  });

});
