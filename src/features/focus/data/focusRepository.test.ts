import { afterEach, describe, expect, it } from "vitest";
import { database } from "../../../core/database/database";
import { focusRepository } from "./focusRepository";

afterEach(async () => {
  await Promise.all([database.focusSessions.clear(), database.habitEntries.clear(), database.syncOperations.clear()]);
});

describe("focus repository", () => {
  it("allows only one active local session", async () => {
    await focusRepository.start("pomodoro25", 1_500);
    await expect(focusRepository.start("long50", 3_000)).rejects.toThrow("Уже запущена другая фокус-сессия");
  });

  it("reconciles an expired timer before starting the next session", async () => {
    const old = new Date(Date.now() - 120_000).toISOString();
    await database.focusSessions.put({
      id: "expired", userId: null, deviceId: null, createdAt: old, updatedAt: old, deletedAt: null, version: 1,
      phase: "focus", taskId: null, habitId: null, mode: "custom", plannedSeconds: 60, focusedSeconds: 0,
      pausedSeconds: 0, startedAt: old, endedAt: null, completedNaturally: false, pausedAt: null,
    });

    const next = await focusRepository.start("stopwatch", null);
    expect(next.endedAt).toBeNull();
    expect((await database.focusSessions.get("expired"))?.completedNaturally).toBe(true);
  });

  it("keeps breaks unlinked and rejects an impossible double link", async () => {
    await expect(focusRepository.start("custom", 300, "task", "habit")).rejects.toThrow("одновременно");
    const breakSession = await focusRepository.start("custom", 300, "task", "habit", "break").catch(() => null);
    expect(breakSession).toBeNull();
    const cleanBreak = await focusRepository.start("custom", 300, "task", null, "break");
    expect(cleanBreak).toMatchObject({ phase: "break", taskId: null, habitId: null });
  });
});
