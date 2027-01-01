import { describe, expect, it } from "vitest";
import {
  createTask,
  inboxTasks,
  localDate,
  todayTasks,
  type TaskDraft,
} from "./task";

const draft: TaskDraft = {
  title: "  Позвонить врачу  ",
  note: "",
  scheduledDate: null,
  deadline: null,
  priority: "none",
  isDailyHighlight: false,
  estimatedMinutes: null,
};

describe("Task and local date rules", () => {
  it("creates, edits, and preserves independent scheduled and deadline dates", () => {
    const task = createTask(
      { ...draft, scheduledDate: "2026-09-29", deadline: "2026-10-02" },
      new Date("2026-09-29T22:30:00Z"),
      "task-1",
    );
    expect(task.title).toBe("Позвонить врачу");
    expect(task.scheduledDate).toBe("2026-09-29");
    expect(task.deadline).toBe("2026-10-02");
    expect({ ...task, scheduledDate: "2026-09-30" }).toMatchObject({
      scheduledDate: "2026-09-30",
      deadline: "2026-10-02",
    });
    expect(localDate(new Date(2026, 8, 29, 23, 59))).toBe("2026-09-29");
  });
  it.skipIf(Intl.DateTimeFormat().resolvedOptions().timeZone !== "America/Los_Angeles")("keeps timestamps on the intended Los Angeles local day across the spring DST change", () => {
    expect(localDate(new Date("2026-03-08T07:30:00.000Z"))).toBe("2026-03-07");
    expect(localDate(new Date("2026-03-08T10:30:00.000Z"))).toBe("2026-03-08");
  });
  it("sends undated active tasks to Inbox, excluding deleted tasks", () => {
    const tasks = [
      createTask(draft, new Date(), "one"),
      createTask({ ...draft, scheduledDate: "2026-09-29" }, new Date(), "two"),
      {
        ...createTask(draft, new Date(), "three"),
        deletedAt: new Date().toISOString(),
      },
    ];
    expect(inboxTasks(tasks).map((t) => t.id)).toEqual(["one"]);
  });
  it("filters Today by local calendar date and separates highlights from others and completed", () => {
    const make = (id: string, changes: Partial<TaskDraft> = {}) =>
      createTask(
        { ...draft, scheduledDate: "2026-09-29", ...changes },
        new Date(),
        id,
      );
    const main = make("main", { isDailyHighlight: true }),
      other = make("other"),
      done = {
        ...make("done"),
        status: "completed" as const,
        completedAt: new Date().toISOString(),
      },
      tomorrow = make("tomorrow", { scheduledDate: "2026-09-30" });
    expect(
      todayTasks([main, other, done, tomorrow], "2026-09-29"),
    ).toMatchObject({ highlights: [main], others: [other], completed: [done] });
  });
});
