import { database } from "../../../core/database/database";
import type { FocusMode, FocusSession } from "../domain/focusSession";
import { persistSyncable } from "../../../core/sync/localMutation";
import { focusCompletionService } from "./focusCompletionService";

const stamp = () => new Date().toISOString();
export const focusRepository = {
  all: () => database.focusSessions.orderBy("startedAt").reverse().toArray(),
  async start(mode: FocusMode, plannedSeconds: number | null, taskId: string | null = null, habitId: string | null = null, phase: FocusSession["phase"] = "focus"): Promise<FocusSession> {
    if (taskId && habitId) throw new Error("Нельзя связать фокус одновременно с делом и привычкой");
    if (mode !== "stopwatch" && (!plannedSeconds || plannedSeconds <= 0)) throw new Error("Длительность фокуса должна быть больше нуля");
    await focusCompletionService.reconcileExpired();
    const active = await database.focusSessions.toCollection().filter((session) => !session.deletedAt && !session.endedAt).first();
    if (active) throw new Error("Уже запущена другая фокус-сессия");
    const now = stamp();
    const row: FocusSession = { id: crypto.randomUUID(), userId: null, deviceId: null, createdAt: now, updatedAt: now, deletedAt: null, version: 1, phase, taskId: phase === "break" ? null : taskId, habitId: phase === "break" ? null : habitId, mode, plannedSeconds: mode === "stopwatch" ? null : plannedSeconds, focusedSeconds: 0, pausedSeconds: 0, startedAt: now, endedAt: null, completedNaturally: false, pausedAt: null };
    await persistSyncable(database.focusSessions, "focusSession", row, "CREATE");
    return row;
  },
  async update(row: FocusSession, patch: Partial<FocusSession>): Promise<FocusSession> { const next = { ...row, ...patch, updatedAt: stamp(), version: row.version + 1 }; await persistSyncable(database.focusSessions, "focusSession", next); return next; },
};
