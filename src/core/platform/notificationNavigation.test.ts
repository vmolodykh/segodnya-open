import { describe, expect, it } from "vitest";
import { destinationForNotification } from "./notificationNavigation";

describe("notification navigation", () => {
  it("opens a task reminder directly when the task id is present", () => {
    expect(destinationForNotification({ kind: "reminder", entityType: "task", entityId: "task-1" }))
      .toEqual({ kind: "tasks", taskId: "task-1" });
  });

  it("opens habits and Focus from their notification payloads", () => {
    expect(destinationForNotification({ kind: "reminder", entityType: "habit", entityId: "habit-1" })).toEqual({ kind: "habits" });
    expect(destinationForNotification({ kind: "focus", sessionId: "focus-1" })).toEqual({ kind: "focus" });
  });

  it("maps routine notifications to the relevant planning surface", () => {
    expect(destinationForNotification({ kind: "routine", category: "morning" })).toEqual({ kind: "today", openMorning: true });
    expect(destinationForNotification({ kind: "routine", category: "evening" })).toEqual({ kind: "today", openEvening: true });
    expect(destinationForNotification({ kind: "routine", category: "weekly" })).toEqual({ kind: "overview" });
  });

  it("ignores unknown payloads", () => {
    expect(destinationForNotification({ kind: "unknown" })).toBeNull();
    expect(destinationForNotification(null)).toBeNull();
  });
});
