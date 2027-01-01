import type { LocalDateKey } from "../../../core/domain/entity";
import type { Habit, HabitEntry } from "../../habits/domain/habit";
import { addLocalDays, habitEntrySucceeded } from "../../habits/domain/habit";
import type { FocusSession } from "../../focus/domain/focusSession";
import { focusSessionLocalDate } from "../../focus/domain/focusSession";
import { localDate, type Task } from "../../tasks/domain/task";
import type { Area, Project } from "../../planning/domain/planning";
import { dateIsInReviewPeriod, type ReviewPeriod } from "./reviewPeriod";

export type AreaReviewMetric = {
  id: string;
  title: string;
  plannedTasks: number;
  completedTasks: number;
  habitEntries: number;
  successfulHabitEntries: number;
};

export type HabitTrendPoint = {
  date: LocalDateKey;
  recorded: number;
  successful: number;
};

export type FocusTrendPoint = {
  date: LocalDateKey;
  focusedSeconds: number;
};

export type ProjectReviewMetric = {
  project: Project;
  plannedTasks: number;
  completedTasks: number;
  completedInPeriod: number;
  nextAction: string | null;
};

export function areaReviewMetrics(
  tasks: Task[],
  habits: Habit[],
  entries: HabitEntry[],
  areas: Area[],
  projects: Project[],
  period: ReviewPeriod,
): AreaReviewMetric[] {
  const activeAreas = areas.filter((area) => !area.archived && !area.deletedAt);
  const areaById = new Map(activeAreas.map((area) => [area.id, area]));
  const projectById = new Map(projects.filter((project) => !project.deletedAt).map((project) => [project.id, project]));
  const metrics = new Map<string, AreaReviewMetric>();
  const ensure = (id: string | null): AreaReviewMetric | undefined => {
    if (id && !areaById.has(id)) return undefined;
    const key = id ?? "unassigned";
    const existing = metrics.get(key);
    if (existing) return existing;
    const next: AreaReviewMetric = {
      id: key,
      title: id ? areaById.get(id)!.title : "Без сферы",
      plannedTasks: 0,
      completedTasks: 0,
      habitEntries: 0,
      successfulHabitEntries: 0,
    };
    metrics.set(key, next);
    return next;
  };

  const liveTasks = tasks.filter((task) => !task.deletedAt && task.status !== "archived");
  for (const task of liveTasks) {
    const areaId = task.areaId ?? projectById.get(task.projectId ?? "")?.areaId ?? null;
    const metric = ensure(areaId);
    if (!metric) continue;
    if (task.scheduledDate && dateIsInReviewPeriod(task.scheduledDate, period)) metric.plannedTasks++;
    if (task.status === "completed" && task.completedAt && dateIsInReviewPeriod(localDate(new Date(task.completedAt)), period)) metric.completedTasks++;
  }

  const habitById = new Map(habits.filter((habit) => !habit.deletedAt).map((habit) => [habit.id, habit]));
  for (const entry of entries) {
    if (entry.deletedAt || !dateIsInReviewPeriod(entry.localDate, period)) continue;
    const habit = habitById.get(entry.habitId);
    if (!habit) continue;
    const metric = ensure(habit.areaId);
    if (!metric) continue;
    metric.habitEntries++;
    if (habitEntrySucceeded(habit, entry)) metric.successfulHabitEntries++;
  }

  return [...metrics.values()].sort((a, b) => a.title.localeCompare(b.title, "ru"));
}

export function habitTrend(entries: HabitEntry[], habits: Habit[], period: ReviewPeriod): HabitTrendPoint[] {
  const habitById = new Map(habits.filter((habit) => !habit.deletedAt).map((habit) => [habit.id, habit]));
  const entryByDate = new Map<LocalDateKey, HabitEntry[]>();
  for (const entry of entries) {
    if (entry.deletedAt || !dateIsInReviewPeriod(entry.localDate, period) || !habitById.has(entry.habitId)) continue;
    const dayEntries = entryByDate.get(entry.localDate) ?? [];
    dayEntries.push(entry);
    entryByDate.set(entry.localDate, dayEntries);
  }
  const result: HabitTrendPoint[] = [];
  for (let date = period.from; date <= period.through; date = addLocalDays(date, 1)) {
    const dayEntries = entryByDate.get(date) ?? [];
    result.push({
      date,
      recorded: dayEntries.length,
      successful: dayEntries.filter((entry) => habitEntrySucceeded(habitById.get(entry.habitId)!, entry)).length,
    });
  }
  return result;
}

export function focusTrend(sessions: FocusSession[], period: ReviewPeriod): FocusTrendPoint[] {
  const totals = new Map<LocalDateKey, number>();
  for (const session of sessions) {
    if (session.deletedAt || session.phase !== "focus") continue;
    const date = focusSessionLocalDate(session);
    if (!dateIsInReviewPeriod(date, period)) continue;
    totals.set(date, (totals.get(date) ?? 0) + session.focusedSeconds);
  }
  const result: FocusTrendPoint[] = [];
  for (let date = period.from; date <= period.through; date = addLocalDays(date, 1)) {
    result.push({ date, focusedSeconds: totals.get(date) ?? 0 });
  }
  return result;
}

export function projectReviewMetrics(tasks: Task[], projects: Project[], period: ReviewPeriod): ProjectReviewMetric[] {
  return projects
    .filter((project) => !project.deletedAt && project.status !== "archived")
    .map((project) => {
      const projectTasks = tasks.filter((task) => task.projectId === project.id && !task.deletedAt && task.status !== "archived");
      const nextAction = projectTasks.filter((task) => task.status === "active").sort((a, b) => a.order - b.order)[0]?.title ?? null;
      return {
        project,
        plannedTasks: projectTasks.filter((task) => task.scheduledDate && dateIsInReviewPeriod(task.scheduledDate, period)).length,
        completedTasks: projectTasks.filter((task) => task.status === "completed").length,
        completedInPeriod: projectTasks.filter((task) => task.status === "completed" && task.completedAt && dateIsInReviewPeriod(localDate(new Date(task.completedAt)), period)).length,
        nextAction,
      };
    });
}
