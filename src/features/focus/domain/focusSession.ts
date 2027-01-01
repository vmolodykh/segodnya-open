import type { SyncableEntity } from "../../../core/domain/entity";
import type { LocalDateKey } from "../../../core/domain/entity";
import { localDate } from "../../tasks/domain/task";

export type FocusMode = "pomodoro25" | "long50" | "custom" | "stopwatch";
export type FocusSession = SyncableEntity & {
  phase: "focus" | "break";
  taskId: string | null;
  habitId: string | null;
  mode: FocusMode;
  plannedSeconds: number | null;
  focusedSeconds: number;
  pausedSeconds: number;
  startedAt: string;
  endedAt: string | null;
  completedNaturally: boolean;
  pausedAt: string | null;
};

export function focusElapsedSeconds(session: FocusSession, now = Date.now()): number {
  const started = Date.parse(session.startedAt);
  const end = session.endedAt ? Date.parse(session.endedAt) : now;
  const pause = session.pausedAt ? end - Date.parse(session.pausedAt) : 0;
  return Math.max(0, Math.floor((end - started - session.pausedSeconds * 1000 - pause) / 1000));
}

export function focusRemainingSeconds(session: FocusSession, now = Date.now()): number | null {
  if (session.plannedSeconds === null) return null;
  return Math.max(0, session.plannedSeconds - focusElapsedSeconds(session, now));
}

export function focusHasNaturallyEnded(session: FocusSession, now = Date.now()): boolean {
  return !session.endedAt && !session.pausedAt && session.plannedSeconds !== null && focusElapsedSeconds(session, now) >= session.plannedSeconds;
}

export function focusPlannedEndAt(session: FocusSession): number | null {
  if (session.plannedSeconds === null) return null;
  const started = Date.parse(session.startedAt);
  if (!Number.isFinite(started)) return null;
  return started + (session.plannedSeconds + session.pausedSeconds) * 1000;
}

export function focusSessionLocalDate(session: FocusSession): LocalDateKey {
  return localDate(new Date(session.startedAt)) as LocalDateKey;
}
