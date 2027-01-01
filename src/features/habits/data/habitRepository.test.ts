import { afterEach, describe, expect, it } from "vitest";
import { database } from "../../../core/database/database";
import { defaultHabitDraft, habitRepository } from "./habitRepository";

afterEach(async () => {
  await Promise.all([database.habits.clear(), database.habitEntries.clear(), database.syncOperations.clear()]);
});

describe("habit sync queue", () => {
  it("coalesces create and later edits into one stable operation", async () => {
    const habit = await habitRepository.create(defaultHabitDraft("Прогулка"));
    const updated = await habitRepository.update(habit.id, { title: "Прогулка каждый день" });
    const operations = await database.syncOperations.toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ id: "habit:" + habit.id, entityType: "habit", entityId: habit.id, operation: "CREATE", payloadVersion: updated.version });
  });

  it("coalesces repeated marks of the same day and soft deletion", async () => {
    const habit = await habitRepository.create(defaultHabitDraft("Вода"));
    const first = await habitRepository.mark(habit, "2026-09-29", 1, "partial");
    const second = await habitRepository.mark(habit, "2026-09-29", 2, "completed");
    let operations = await database.syncOperations.toArray();
    expect(operations).toHaveLength(2);
    expect(operations.find((operation) => operation.entityType === "habitEntry")).toMatchObject({
      id: "habitEntry:" + first.id, entityId: first.id, operation: "CREATE", payloadVersion: second.version,
    });
    await habitRepository.remove(habit.id);
    operations = await database.syncOperations.toArray();
    expect(operations).toHaveLength(2);
    expect(operations.find((operation) => operation.entityType === "habit")).toMatchObject({
      id: "habit:" + habit.id, operation: "DELETE",
    });
  });

  it("clears a habit mark without turning it into a fake partial entry and can mark it again", async () => {
    const habit = await habitRepository.create(defaultHabitDraft("Чтение"));
    const marked = await habitRepository.mark(habit, "2026-09-29", 1, "completed");
    await habitRepository.clearEntry(habit.id, "2026-09-29");
    const cleared = await database.habitEntries.get(marked.id);
    expect(cleared).toMatchObject({ id: marked.id, deletedAt: expect.any(String) });
    expect((await database.syncOperations.get(`habitEntry:${marked.id}`))?.operation).toBe("DELETE");

    const markedAgain = await habitRepository.mark(habit, "2026-09-29", 1, "completed");
    expect(markedAgain.id).toBe(marked.id);
    expect(markedAgain.deletedAt).toBeNull();
    expect(markedAgain.status).toBe("completed");
  });

});
