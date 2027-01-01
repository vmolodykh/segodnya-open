import { database } from "../../../core/database/database";
import type { Area, DailyPlan, Goal, Project, WeeklyOutcome, WeeklyPlan } from "../domain/planning";
import type { LocalDateKey } from "../../../core/domain/entity";
import { persistSyncable } from "../../../core/sync/localMutation";

const now = () => new Date().toISOString();
function metadata<T extends { id: string }>(value: T) {
  const stamp = now();
  return { ...value, userId: null, deviceId: null, createdAt: stamp, updatedAt: stamp, deletedAt: null, version: 1 };
}

export const planningRepository = {
  areas: () => database.areas.toArray(),
  goals: () => database.goals.toArray(),
  projects: () => database.projects.toArray(),
  weeklyPlans: () => database.weeklyPlans.toArray(),
  outcomes: () => database.weeklyOutcomes.toArray(),
  dailyFor: (date: string) => database.dailyPlans.where("localDate").equals(date).first(),

  async startDay(date: string): Promise<DailyPlan> {
    const old = await this.dailyFor(date);
    const stamp = now();
    const plan: DailyPlan = old
      ? { ...old, startedAt: old.startedAt ?? stamp, updatedAt: stamp, version: old.version + 1 }
      : metadata({ id: crypto.randomUUID(), localDate: date as LocalDateKey, highlightTaskIds: [], startedAt: stamp, closedAt: null, note: "" });
    await persistSyncable(database.dailyPlans, "dailyPlan", plan, old ? "UPDATE" : "CREATE");
    return plan;
  },

  async closeDay(date: string): Promise<DailyPlan> {
    const old = await this.dailyFor(date);
    const stamp = now();
    const plan: DailyPlan = old
      ? { ...old, closedAt: stamp, updatedAt: stamp, version: old.version + 1 }
      : metadata({ id: crypto.randomUUID(), localDate: date as LocalDateKey, highlightTaskIds: [], startedAt: null, closedAt: stamp, note: "" });
    await persistSyncable(database.dailyPlans, "dailyPlan", plan, old ? "UPDATE" : "CREATE");
    return plan;
  },

  async createArea(title: string, icon = "◯", order = Date.now()): Promise<Area> {
    const row = metadata({ id: crypto.randomUUID(), title, icon, order, archived: false });
    await persistSyncable(database.areas, "area", row, "CREATE");
    return row;
  },

  async createGoal(title: string, areaId: string | null = null): Promise<Goal> {
    const row = metadata({ id: crypto.randomUUID(), title, desiredOutcome: "", why: "", areaId, targetDate: null, status: "active" as const, progressState: "not_started" as const });
    await persistSyncable(database.goals, "goal", row, "CREATE");
    return row;
  },

  async createProject(title: string, goalId: string | null = null, areaId: string | null = null): Promise<Project> {
    const row = metadata({ id: crypto.randomUUID(), title, description: "", goalId, areaId, status: "active" as const, deadline: null, completedAt: null });
    await persistSyncable(database.projects, "project", row, "CREATE");
    return row;
  },

  async updateGoal(goal: Goal, patch: Partial<Goal>): Promise<Goal> {
    const next = { ...goal, ...patch, updatedAt: now(), version: goal.version + 1 };
    await persistSyncable(database.goals, "goal", next);
    return next;
  },

  async updateProject(project: Project, patch: Partial<Project>): Promise<Project> {
    const next = { ...project, ...patch, updatedAt: now(), version: project.version + 1 };
    await persistSyncable(database.projects, "project", next);
    return next;
  },

  async updateArea(area: Area, patch: Partial<Area>): Promise<Area> {
    const next = { ...area, ...patch, updatedAt: now(), version: area.version + 1 };
    await persistSyncable(database.areas, "area", next);
    return next;
  },

  async planFor(date: string): Promise<WeeklyPlan> {
    const start = date as WeeklyPlan["weekStartDate"];
    const existing = await database.weeklyPlans.where("weekStartDate").equals(start).first();
    if (existing) return existing;
    const row = metadata({ id: crypto.randomUUID(), weekStartDate: start, note: "", reviewedAt: null });
    await persistSyncable(database.weeklyPlans, "weeklyPlan", row, "CREATE");
    return row;
  },

  async updateWeeklyPlan(plan: WeeklyPlan, patch: Partial<Pick<WeeklyPlan, "note" | "reviewedAt">>): Promise<WeeklyPlan> {
    const next = { ...plan, ...patch, updatedAt: now(), version: plan.version + 1 };
    await persistSyncable(database.weeklyPlans, "weeklyPlan", next);
    return next;
  },

  async addOutcome(planId: string, title: string, goalId: string | null = null, projectId: string | null = null): Promise<WeeklyOutcome> {
    const existing = await database.weeklyOutcomes.where("weeklyPlanId").equals(planId).toArray();
    const order = Math.max(0, ...existing.filter((outcome) => !outcome.deletedAt).map((outcome) => outcome.order)) + 1;
    const row = metadata({ id: crypto.randomUUID(), weeklyPlanId: planId, title, goalId, projectId, status: "active" as const, order });
    await persistSyncable(database.weeklyOutcomes, "weeklyOutcome", row, "CREATE");
    return row;
  },

  async updateOutcome(
    outcome: WeeklyOutcome,
    patch: Partial<Pick<WeeklyOutcome, "title" | "status" | "order" | "goalId" | "projectId">>,
  ): Promise<WeeklyOutcome> {
    const next = { ...outcome, ...patch, updatedAt: now(), version: outcome.version + 1 };
    await persistSyncable(database.weeklyOutcomes, "weeklyOutcome", next);
    return next;
  },
};
