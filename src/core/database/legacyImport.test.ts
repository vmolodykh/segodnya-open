import { afterEach, describe, expect, it, vi } from "vitest";
import { database } from "./database";
import { importLegacyData, previewLegacyImport } from "./legacyImport";

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all([database.tasks.clear(), database.steps.clear(), database.habits.clear(), database.habitEntries.clear(), database.focusSessions.clear()]);
});

describe("legacy imports", () => {
  it("previews and imports Dela tasks and steps idempotently", async () => {
    const payload = { state: { tasks: [{ id: "task-7", title: "Подготовить встречу", today: true, steps: [{ id: "step-1", text: "Собрать вопросы" }] }] } };
    expect(previewLegacyImport("dela", payload)).toMatchObject({ tasks: 1, habits: 0 });
    expect((await importLegacyData("dela", payload)).tasks).toBe(1);
    await database.tasks.update("legacy:dela:task-7", { title: "Моя правка" });
    expect((await importLegacyData("dela", payload)).tasks).toBe(0);
    expect(await database.tasks.count()).toBe(1);
    expect(await database.tasks.get("legacy:dela:task-7")).toMatchObject({ title: "Моя правка", scheduledDate: expect.any(String), userId: null });
    expect(await database.steps.count()).toBe(1);
  });

  it("imports habit definitions and history without duplicating them", async () => {
    const payload = { habits: { water: { name: "Вода", type: "count", target: 6, schedule: { mode: "daily" } } }, logs: {
      "water__2026-09-28": { habitId: "water", date: "2026-09-28", value: 6 },
      "water__2026-09-27": { habitId: "water", date: "2026-09-27", value: 2 },
      "water__2026-09-26": { habitId: "water", date: "2026-09-26", status: "missed", value: 0 },
    } };
    expect(previewLegacyImport("habits", payload)).toMatchObject({ habits: 1, entries: 3 });
    await importLegacyData("habits", payload);
    await database.habits.update("legacy:habits:water", { title: "Моя вода" });
    await database.habitEntries.update("legacy:habits:entry:water__2026-09-28", { value: 4 });
    const repeated = await importLegacyData("habits", payload);
    expect(repeated).toMatchObject({ habits: 0, entries: 0 });
    expect(await database.habits.count()).toBe(1);
    expect(await database.habits.get("legacy:habits:water")).toMatchObject({ title: "Моя вода", type: "count" });
    expect(await database.habitEntries.count()).toBe(3);
    expect(await database.habitEntries.toArray()).toEqual(expect.arrayContaining([
      expect.objectContaining({ localDate: "2026-09-28", status: "completed", value: 4 }),
      expect.objectContaining({ localDate: "2026-09-27", status: "partial", value: 2 }),
      expect.objectContaining({ localDate: "2026-09-26", status: "skipped", value: 0 }),
    ]));
  });

  it("imports array-shaped Habits definitions and logs exactly as previewed", async () => {
    const payload = { state: { habits: [
      { id: "walk", name: "Прогулка", type: "count", target: 2 },
    ], logs: [
      { id: "walk-log-1", habitId: "walk", date: "2026-09-28", value: 2, status: "done" },
    ] } };
    expect(previewLegacyImport("habits", payload)).toMatchObject({ habits: 1, entries: 1, errors: [] });
    expect(await importLegacyData("habits", payload)).toMatchObject({ habits: 1, entries: 1 });
    expect(await database.habits.get("legacy:habits:walk")).toMatchObject({ title: "Прогулка", type: "count" });
    expect(await database.habitEntries.get("legacy:habits:entry:walk-log-1")).toMatchObject({ habitId: "legacy:habits:walk", localDate: "2026-09-28", status: "completed" });
    expect(await importLegacyData("habits", payload)).toMatchObject({ habits: 0, entries: 0 });
  });

  it("falls back to the Habits log key date when the row date is invalid", async () => {
    const payload = { habits: { water: { name: "Вода", type: "count", target: 1 } }, logs: { "water__2026-09-28": { habitId: "water", date: "invalid", value: 1 } } };
    expect(previewLegacyImport("habits", payload).errors).toEqual([]);
    await importLegacyData("habits", payload);
    expect(await database.habitEntries.toArray()).toEqual([expect.objectContaining({ localDate: "2026-09-28", status: "completed", value: 1 })]);
  });

  it("imports completed Focus sessions idempotently", async () => {
    await importLegacyData("dela", { state: { tasks: [{ id: "task-9", title: "Сверстать страницу" }] } });
    const payload = { history: { session: { id: "session-1", taskId: "task-9", startedAt: Date.parse("2026-09-28T10:00:00Z"), endedAt: Date.parse("2026-09-28T10:25:00Z"), durationMs: 25 * 60 * 1000 } } };
    expect(previewLegacyImport("focus", payload).focusSessions).toBe(1);
    await importLegacyData("focus", payload);
    await database.focusSessions.update("legacy:focus:session-1", { focusedSeconds: 1200 });
    expect((await importLegacyData("focus", payload)).focusSessions).toBe(0);
    expect(await database.focusSessions.count()).toBe(1);
    expect(await database.focusSessions.get("legacy:focus:session-1")).toMatchObject({ focusedSeconds: 1200, completedNaturally: true, taskId: "legacy:dela:task-9", userId: null });
  });

  it("imports array-shaped Focus history exactly as previewed", async () => {
    const payload = { history: [
      { id: "session-array", startedAt: Date.parse("2026-09-28T10:00:00Z"), endedAt: Date.parse("2026-09-28T10:25:00Z"), durationMs: 25 * 60 * 1000 },
    ] };
    expect(previewLegacyImport("focus", payload)).toMatchObject({ focusSessions: 1, errors: [] });
    expect(await importLegacyData("focus", payload)).toMatchObject({ focusSessions: 1 });
    expect(await database.focusSessions.get("legacy:focus:session-array")).toMatchObject({ focusedSeconds: 1500, completedNaturally: true });
    expect(await importLegacyData("focus", payload)).toMatchObject({ focusSessions: 0 });
  });

  it("rolls back the import transaction if a table write fails", async () => {
    await database.tasks.put({ id: "existing", title: "Сохранить" } as never);
    vi.spyOn(database.tasks, "bulkAdd").mockRejectedValueOnce(new Error("simulated write failure"));
    const payload = { state: { tasks: [{ id: "valid", title: "Новая задача" }] } };
    await expect(importLegacyData("dela", payload)).rejects.toThrow();
    expect(await database.tasks.count()).toBe(1);
    expect(await database.tasks.get("existing")).toEqual({ id: "existing", title: "Сохранить" });
  });

  it("rejects an unrelated or malformed file before writing any records", async () => {
    await database.tasks.put({ id: "existing", title: "Сохранить" } as never);
    expect(previewLegacyImport("dela", { random: [] }).errors).toContain("В файле не найден список дел из приложения «Дела».");
    const payload = { state: { tasks: [{ id: "broken", note: "без названия" }] } };
    expect(previewLegacyImport("dela", payload).errors).toContain("У дела №1 нет названия.");
    await expect(importLegacyData("dela", payload)).rejects.toThrow("У дела №1 нет названия.");
    expect(await database.tasks.toArray()).toEqual([expect.objectContaining({ id: "existing" })]);
  });

  it("shows invalid habit log dates in the preview and blocks the import", async () => {
    const payload = { habits: { water: { name: "Вода" } }, logs: { water__invalid: { habitId: "water", value: 1 } } };
    const preview = previewLegacyImport("habits", payload);
    expect(preview.errors).toContain("У отметки №1 не указана корректная дата.");
    await expect(importLegacyData("habits", payload)).rejects.toThrow("не указана корректная дата");
    expect(await database.habits.count()).toBe(0);
  });
});
