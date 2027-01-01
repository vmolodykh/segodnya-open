import { afterEach, describe, expect, it } from "vitest";
import { database } from "../../../core/database/database";
import { focusSessionLocalDate, type FocusSession } from "../domain/focusSession";
import type { Habit, HabitEntry } from "../../habits/domain/habit";
import { focusCompletionService } from "./focusCompletionService";
import { localDate } from "../../tasks/domain/task";

afterEach(async () => {
  await Promise.all([database.focusSessions.clear(), database.habits.clear(), database.habitEntries.clear(), database.syncOperations.clear()]);
});

function session(id: string, overrides: Partial<FocusSession> = {}): FocusSession {
  const startedAt = "2026-05-02T12:00:00.000Z";
  return {
    id, userId: null, deviceId: null, createdAt: startedAt, updatedAt: startedAt,
    deletedAt: null, version: 1, phase: "focus", taskId: null, habitId: "stretch",
    mode: "pomodoro25", plannedSeconds: 1_500, focusedSeconds: 0, pausedSeconds: 0,
    startedAt, endedAt: null, completedNaturally: false, pausedAt: null, ...overrides,
  };
}

function durationHabit(): Habit {
  return {
    id: "stretch", userId: null, deviceId: null, createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z", deletedAt: null, version: 1,
    title: "Растяжка", description: "", type: "duration", targetValue: 30, unit: "мин",
    schedule: { mode: "daily" }, scheduleHistory: [], goalId: null, areaId: null,
    status: "active", pausedUntil: null, timeOfDay: null, order: 1,
  };
}

describe("focus session recovery", () => {
  it("closes an expired session at its planned time and credits a linked duration habit once", async () => {
    const now = Date.parse("2026-05-02T12:50:00.000Z");
    const expired = session("expired");
    await database.focusSessions.put(expired);
    await database.habits.put(durationHabit());
    const date = focusSessionLocalDate(expired);
    const previous: HabitEntry = {
      id: "prior-entry", habitId: "stretch", localDate: date, value: 10, status: "partial",
      note: "", userId: null, deviceId: null, createdAt: expired.startedAt,
      updatedAt: expired.startedAt, deletedAt: null, version: 1,
    };
    await database.habitEntries.put(previous);

    const results = await Promise.all([
      focusCompletionService.reconcileExpired(now),
      focusCompletionService.reconcileExpired(now),
    ]);
    const recovered = results.flat();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({
      endedAt: "2026-05-02T12:25:00.000Z",
      focusedSeconds: 1_500,
      completedNaturally: true,
    });
    expect(await database.habitEntries.get(previous.id)).toMatchObject({
      value: 35, status: "completed", version: 2,
    });
    expect(await database.syncOperations.count()).toBe(2);
    await focusCompletionService.reconcileExpired(now + 60_000);
    expect(await database.habitEntries.get(previous.id)).toMatchObject({ value: 35, version: 2 });
    expect(await database.syncOperations.count()).toBe(2);
  });

  it("does not auto-finish a paused or not-yet-expired session", async () => {
    const now = Date.parse("2026-05-02T12:50:00.000Z");
    await database.focusSessions.bulkPut([
      session("paused", { pausedAt: "2026-05-02T12:20:00.000Z" }),
      session("running", { startedAt: "2026-05-02T12:45:00.000Z" }),
    ]);
    expect(await focusCompletionService.reconcileExpired(now)).toEqual([]);
    expect(await database.focusSessions.get("paused")).toMatchObject({ endedAt: null });
    expect(await database.focusSessions.get("running")).toMatchObject({ endedAt: null });
  });

  it("credits a Focus session crossing local midnight to the day it started", async () => {
    const startedAt = new Date(2026, 4, 2, 23, 50).toISOString();
    const focus = session("cross-midnight", { startedAt, createdAt: startedAt, updatedAt: startedAt });
    const startedDate = focusSessionLocalDate(focus);
    const endedAt = new Date(Date.parse(startedAt) + 1_500_000);
    const nextDate = localDate(endedAt);
    expect(nextDate).not.toBe(startedDate);
    await database.focusSessions.put(focus);
    await database.habits.put(durationHabit());

    const [completed] = await focusCompletionService.reconcileExpired(endedAt.getTime());

    expect(completed).toMatchObject({
      endedAt: endedAt.toISOString(), focusedSeconds: 1_500, completedNaturally: true,
    });
    expect(await database.habitEntries.where("[habitId+localDate]").equals(["stretch", startedDate]).first())
      .toMatchObject({ localDate: startedDate, value: 25, status: "partial" });
    expect(await database.habitEntries.where("[habitId+localDate]").equals(["stretch", nextDate]).first()).toBeUndefined();
  });

  it("credits a duration habit using the parameters that were active on the session date", async () => {
    const startedAt = "2026-05-02T12:00:00.000Z";
    const focus = session("historical-duration", { startedAt, createdAt: startedAt, updatedAt: startedAt });
    const changedHabit: Habit = {
      ...durationHabit(),
      type: "count", targetValue: 5, unit: "раз",
      scheduleHistory: [
        { from: "2026-01-01", through: "2026-05-02", status: "active", schedule: { mode: "daily" }, habitType: "duration", targetValue: 20, unit: "мин" },
        { from: "2026-05-03", through: null, status: "active", schedule: { mode: "daily" }, habitType: "count", targetValue: 5, unit: "раз" },
      ],
    };
    await database.focusSessions.put(focus);
    await database.habits.put(changedHabit);

    await focusCompletionService.reconcileExpired(Date.parse("2026-05-02T12:30:00.000Z"));

    const entry = await database.habitEntries.where("[habitId+localDate]").equals([changedHabit.id, "2026-05-02"]).first();
    expect(entry).toMatchObject({ value: 25, status: "completed" });
  });

});
