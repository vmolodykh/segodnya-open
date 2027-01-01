import { describe, expect, it } from "vitest";
import { nextTaskOccurrence } from "./recurrence";
import { createTask, type Task } from "./task";

const task: Task = { ...createTask({ title: "Полить растения", note: "", scheduledDate: "2026-01-31", deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null, timeOfDay: null, scheduledTime: null, someday: false, projectId: null, goalId: null, areaId: null, recurrenceRule: { frequency: "monthly", interval: 1, weekdays: [], endDate: null, afterCompletion: false }, reminderId: null }, new Date("2026-01-01T12:00:00Z")), status: "active" };

describe("task recurrence", () => {
  it("clamps monthly occurrences and skips missed repeats", () => {
    expect(nextTaskOccurrence(task, "2026-02-02")).toBe("2026-02-28");
  });
  it("creates the next occurrence after actual completion when selected", () => {
    const after = { ...task, recurrenceRule: { ...task.recurrenceRule!, frequency: "daily" as const, afterCompletion: true } };
    expect(nextTaskOccurrence(after, "2026-03-08")).toBe("2026-03-09");
  });
  it("calculates month repeats from the original date without end-of-month drift", () => {
    expect(nextTaskOccurrence(task, "2026-03-30")).toBe("2026-03-31");
  });
  it("skips missed daily interval occurrences without accumulating them", () => {
    const everyTwoDays = { ...task, recurrenceRule: { ...task.recurrenceRule!, frequency: "daily" as const, interval: 2 } };
    expect(nextTaskOccurrence(everyTwoDays, "2026-02-05")).toBe("2026-02-06");
  });
  it("uses selected weekdays in the configured interval of weeks", () => {
    const selectedDays = { ...task, scheduledDate: "2026-01-26" as Task["scheduledDate"], recurrenceRule: { ...task.recurrenceRule!, frequency: "weekly" as const, interval: 2, weekdays: [3, 5] } };
    expect(nextTaskOccurrence(selectedDays, "2026-01-27")).toBe("2026-01-28");
    expect(nextTaskOccurrence(selectedDays, "2026-02-01")).toBe("2026-02-11");
  });
  it("supports a custom weekday interval and caps it at its end date", () => {
    const custom = { ...task, scheduledDate: "2026-01-26" as Task["scheduledDate"], recurrenceRule: { ...task.recurrenceRule!, frequency: "custom" as const, interval: 2, weekdays: [3], endDate: "2026-01-28" as NonNullable<Task["recurrenceRule"]>["endDate"] } };
    expect(nextTaskOccurrence(custom, "2026-01-27")).toBe("2026-01-28");
    expect(nextTaskOccurrence(custom, "2026-01-28")).toBeNull();
  });
  it("anchors after-completion weekly repeats to the actual completion date", () => {
    const after = { ...task, recurrenceRule: { ...task.recurrenceRule!, frequency: "weekly" as const, interval: 2, weekdays: [1, 4], afterCompletion: true } };
    expect(nextTaskOccurrence(after, "2026-02-02")).toBe("2026-02-16");
  });
  it("keeps daily local-date occurrences consecutive across spring DST", () => {
    const daily = { ...task, scheduledDate: "2026-03-07" as Task["scheduledDate"], recurrenceRule: { ...task.recurrenceRule!, frequency: "daily" as const, afterCompletion: false } };
    expect(nextTaskOccurrence(daily, "2026-03-07")).toBe("2026-03-08");
    expect(nextTaskOccurrence(daily, "2026-03-08")).toBe("2026-03-09");
  });
  it("keeps daily local-date occurrences consecutive across autumn DST", () => {
    const daily = { ...task, scheduledDate: "2026-10-31" as Task["scheduledDate"], recurrenceRule: { ...task.recurrenceRule!, frequency: "daily" as const, afterCompletion: false } };
    expect(nextTaskOccurrence(daily, "2026-10-31")).toBe("2026-11-01");
    expect(nextTaskOccurrence(daily, "2026-11-01")).toBe("2026-11-02");
  });
});
