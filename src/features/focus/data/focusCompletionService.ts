import { database } from "../../../core/database/database";
import { queueSyncOperation } from "../../../core/sync/syncOperation";
import { localDeviceId } from "../../../core/sync/deviceIdentity";
import { habitParametersForDate } from "../../habits/domain/habit";
import { focusElapsedSeconds, focusHasNaturallyEnded, focusPlannedEndAt, focusSessionLocalDate, type FocusSession } from "../domain/focusSession";

export const focusCompletionService = {
  async complete(sessionId: string, naturally: boolean, now = Date.now()): Promise<FocusSession | null> {
    let completed: FocusSession | null = null;
    await database.transaction("rw", [database.focusSessions, database.habits, database.habitEntries, database.syncOperations], async () => {
      const session = await database.focusSessions.get(sessionId);
      if (!session || session.endedAt || session.deletedAt || naturally && !focusHasNaturallyEnded(session, now)) return;
      const endAt = naturally ? focusPlannedEndAt(session) : Math.max(now, Date.parse(session.startedAt));
      const focusedSeconds = naturally ? session.plannedSeconds ?? 0 : focusElapsedSeconds(session, now);
      if (endAt === null) return;
      completed = { ...session, deviceId: session.deviceId ?? localDeviceId(), endedAt: new Date(endAt).toISOString(), focusedSeconds, completedNaturally: naturally, pausedAt: null, updatedAt: new Date(now).toISOString(), version: session.version + 1 };
      await database.focusSessions.put(completed);
      await queueSyncOperation(completed, "focusSession", "UPDATE", session);

      if (session.phase !== "focus" || !session.habitId || focusedSeconds < 60) return;
      const habit = await database.habits.get(session.habitId);
      if (!habit || habit.deletedAt) return;
      const localDate = focusSessionLocalDate(session);
      const parameters = habitParametersForDate(habit, localDate);
      if (parameters.type !== "duration") return;
      const previous = await database.habitEntries.where("[habitId+localDate]").equals([habit.id, localDate]).first();
      const value = (previous && !previous.deletedAt ? previous.value : 0) + Math.floor(focusedSeconds / 60);
      const updatedAt = new Date(now).toISOString();
      const entry = {
        id: previous?.id ?? crypto.randomUUID(), habitId: habit.id, localDate, value,
        status: value >= parameters.targetValue ? "completed" as const : "partial" as const,
        note: previous?.note ?? "", userId: null, deviceId: previous?.deviceId ?? localDeviceId(),
        createdAt: previous?.createdAt ?? updatedAt, updatedAt, deletedAt: null,
        version: (previous?.version ?? 0) + 1,
      };
      await database.habitEntries.put(entry);
      await queueSyncOperation(entry, "habitEntry", previous ? "UPDATE" : "CREATE", previous ? { ...previous } : null);
    });
    if (completed && typeof window !== "undefined") window.dispatchEvent(new Event("segodnya-data-changed"));
    return completed;
  },

  async reconcileExpired(now = Date.now()): Promise<FocusSession[]> {
    const active = await database.focusSessions.toCollection().filter((session) => !session.endedAt && !session.deletedAt).toArray();
    const recovered: FocusSession[] = [];
    for (const session of active) {
      const completed = await this.complete(session.id, true, now);
      if (completed) recovered.push(completed);
    }
    return recovered;
  },
};
