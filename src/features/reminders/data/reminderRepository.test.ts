import { afterEach, describe, expect, it, vi } from "vitest";
import { database } from "../../../core/database/database";

const notificationMocks = vi.hoisted(() => ({
  scheduleReminder: vi.fn(async () => true),
  cancelReminder: vi.fn(async () => undefined),
}));

vi.mock("../../../core/platform/notificationService", () => ({
  notificationService: notificationMocks,
}));

import { reminderRepository } from "./reminderRepository";

afterEach(async () => {
  notificationMocks.scheduleReminder.mockClear();
  notificationMocks.cancelReminder.mockClear();
  await Promise.all([database.reminders.clear(), database.syncOperations.clear()]);
});

describe("reminder sync queue", () => {
  it("coalesces reminder edits and soft deletion into one stable operation", async () => {
    const first = await reminderRepository.setTaskReminder("task-1", "2026-09-30", "09:00", null, "Позвонить");
    const updated = await reminderRepository.setTaskReminder("task-1", "2026-09-30", "10:00", first.id, "Позвонить");
    let operations = await database.syncOperations.toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      id: "reminder:" + first.id, entityType: "reminder", entityId: first.id, operation: "CREATE", payloadVersion: updated.version,
    });
    await reminderRepository.remove(first.id);
    operations = await database.syncOperations.toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ id: "reminder:" + first.id, operation: "DELETE" });
  });
});
