import { describe, expect, it } from "vitest";
import { todayService } from "./todayService";
import { createTask } from "../../tasks/domain/task";

const draft = { title: "Дело", note: "", scheduledDate: "2026-09-29", deadline: null, priority: "none" as const, isDailyHighlight: false, estimatedMinutes: null, timeOfDay: null, scheduledTime: null, someday: false, projectId: null, goalId: null, areaId: null, recurrenceRule: null, reminderId: null };
describe("Today next action", () => {
  it("chooses a highlighted task and explains the recommendation", () => {
    const normal = createTask(draft, new Date("2026-01-01T00:00:00Z"), "normal");
    const main = { ...createTask({ ...draft, title: "Главное", isDailyHighlight: true }, new Date("2026-01-01T00:01:00Z"), "main") };
    expect(todayService.nextAction([normal, main], "2026-09-29")?.task.id).toBe("main");
    expect(todayService.nextAction([normal, main], "2026-09-29")?.reason).toContain("главное");
    expect(todayService.nextAction([normal, main], "2026-09-29")?.next?.id).toBe("normal");
  });

  it("uses deadline, scheduled time, manual order, then priority as stable tie breakers", () => {
    const later = createTask({ ...draft, title: "Позже", scheduledTime: "15:00", priority: "high" }, new Date("2026-01-01T00:00:00Z"), "later");
    const earlier = createTask({ ...draft, title: "Раньше", scheduledTime: "09:00", priority: "low" }, new Date("2026-01-01T00:00:01Z"), "earlier");
    const deadline = createTask({ ...draft, title: "Дедлайн", deadline: "2026-09-29", scheduledTime: "23:00" }, new Date("2026-01-01T00:00:02Z"), "deadline");
    const result = todayService.nextAction([later, earlier, deadline], "2026-09-29");
    expect(result?.task.id).toBe("deadline");
    expect(result?.next?.id).toBe("earlier");
  });
  it("temporarily skips the current recommendation and moves to the next ranked task", () => {
    const first = createTask({ ...draft, title: "Первое", isDailyHighlight: true }, new Date("2026-01-01T00:00:00Z"), "first");
    const second = createTask({ ...draft, title: "Второе", priority: "high" }, new Date("2026-01-01T00:01:00Z"), "second");
    const result = todayService.nextAction([first, second], "2026-09-29", "10:00", ["first"]);
    expect(result?.task.id).toBe("second");
    expect(result?.next?.id).toBe("first");
  });

});
