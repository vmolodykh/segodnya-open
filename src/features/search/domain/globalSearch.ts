import type { Habit } from "../../habits/domain/habit";
import type { Goal, Project } from "../../planning/domain/planning";
import type { Task } from "../../tasks/domain/task";

export type SearchHit =
  | { kind: "task"; id: string; title: string; detail: string; task: Task }
  | { kind: "habit"; id: string; title: string; detail: string }
  | { kind: "project"; id: string; title: string; detail: string }
  | { kind: "goal"; id: string; title: string; detail: string };

function rank(title: string, detail: string, query: string): number {
  const normalizedTitle = title.toLocaleLowerCase("ru");
  if (normalizedTitle === query) return 0;
  if (normalizedTitle.startsWith(query)) return 1;
  if (normalizedTitle.includes(query)) return 2;
  if (detail.toLocaleLowerCase("ru").includes(query)) return 3;
  return Number.POSITIVE_INFINITY;
}

export function searchEntities(query: string, data: { tasks: Task[]; habits: Habit[]; projects: Project[]; goals: Goal[] }): SearchHit[] {
  const value = query.trim().toLocaleLowerCase("ru");
  if (!value) return [];
  const hits: SearchHit[] = [];
  for (const task of data.tasks) {
    if (task.deletedAt) continue;
    const detail = [task.note, task.status === "completed" ? "завершено" : "дело"].filter(Boolean).join(" · ");
    if (Number.isFinite(rank(task.title, detail, value))) hits.push({ kind: "task", id: task.id, title: task.title, detail, task });
  }
  for (const habit of data.habits) {
    if (habit.deletedAt) continue;
    const detail = `Привычка · ${habit.status === "active" ? "активна" : habit.status === "paused" ? "на паузе" : "в архиве"}`;
    if (Number.isFinite(rank(habit.title, detail, value))) hits.push({ kind: "habit", id: habit.id, title: habit.title, detail });
  }
  for (const project of data.projects) {
    if (project.deletedAt) continue;
    const detail = `Проект · ${project.status === "active" ? "в работе" : project.status}`;
    if (Number.isFinite(rank(project.title, `${project.description} ${detail}`, value))) hits.push({ kind: "project", id: project.id, title: project.title, detail });
  }
  for (const goal of data.goals) {
    if (goal.deletedAt) continue;
    const detail = `Цель · ${goal.status === "active" ? "в работе" : goal.status}`;
    if (Number.isFinite(rank(goal.title, `${goal.desiredOutcome} ${goal.why} ${detail}`, value))) hits.push({ kind: "goal", id: goal.id, title: goal.title, detail });
  }
  return hits.sort((a, b) => rank(a.title, a.detail, value) - rank(b.title, b.detail, value) || a.title.localeCompare(b.title, "ru")).slice(0, 50);
}
