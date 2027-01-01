import type { LocalDateKey, SyncableEntity } from "../../../core/domain/entity";

export type Project = SyncableEntity & { title: string; description: string; goalId: string | null; areaId: string | null; status: "active" | "paused" | "completed" | "archived"; deadline: LocalDateKey | null; completedAt: string | null };
export type Goal = SyncableEntity & { title: string; desiredOutcome: string; why: string; areaId: string | null; targetDate: LocalDateKey | null; status: "active" | "paused" | "achieved" | "abandoned" | "archived"; progressState: "not_started" | "in_progress" | "near_done" | "achieved" };
export type Area = SyncableEntity & { title: string; icon: string; order: number; archived: boolean };
export type DailyPlan = SyncableEntity & { localDate: LocalDateKey; highlightTaskIds: string[]; startedAt: string | null; closedAt: string | null; note: string };
export type WeeklyPlan = SyncableEntity & { weekStartDate: LocalDateKey; note: string; reviewedAt: string | null };
export type WeeklyOutcome = SyncableEntity & { weeklyPlanId: string; title: string; goalId: string | null; projectId: string | null; status: "active" | "achieved" | "dropped"; order: number };
export type Review = SyncableEntity & { type: "daily" | "weekly" | "monthly"; periodKey: string; note: string; completedAt: string | null };

export function weekStart(date: LocalDateKey): LocalDateKey {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(year, month - 1, day, 12);
  value.setDate(value.getDate() - ((value.getDay() + 6) % 7));
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}` as LocalDateKey;
}
