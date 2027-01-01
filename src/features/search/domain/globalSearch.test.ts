import { describe, expect, it } from "vitest";
import { searchEntities } from "./globalSearch";
import type { Habit } from "../../habits/domain/habit";
import type { Goal, Project } from "../../planning/domain/planning";
import { createTask, type Task } from "../../tasks/domain/task";

const task = (id: string, title: string, note = ""): Task => createTask({ title, note, scheduledDate: null, deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null, timeOfDay: null, scheduledTime: null, someday: false, projectId: null, goalId: null, areaId: null, recurrenceRule: null, reminderId: null }, new Date("2026-09-29T00:00:00Z"), id);
const habit = { id: "h1", title: "Читать перед сном", status: "active", deletedAt: null } as Habit;
const project = { id: "p1", title: "Запустить сайт", description: "Страница проекта", status: "active", deletedAt: null } as Project;
const goal = { id: "g1", title: "Новый навык", desiredOutcome: "изучить TypeScript", why: "", status: "active", deletedAt: null } as Goal;

describe("searchEntities", () => {
  it("searches across tasks, habits, projects, and goals", () => {
    const hits = searchEntities("новый", { tasks: [task("t1", "Новый договор")], habits: [habit], projects: [project], goals: [goal] });
    expect(hits.map((hit) => hit.kind)).toEqual(["task", "goal"]);
  });

  it("matches task notes case-insensitively and excludes trash", () => {
    const deleted = { ...task("t2", "Старое дело"), deletedAt: "2026-09-29T00:00:00Z" };
    const hits = searchEntities("TYPESCRIPT", { tasks: [task("t1", "Записаться", "Изучить TypeScript") , deleted], habits: [], projects: [], goals: [] });
    expect(hits.map((hit) => hit.id)).toEqual(["t1"]);
  });

  it("returns no hits for an empty query", () => {
    expect(searchEntities("  ", { tasks: [task("t1", "Дело")], habits: [], projects: [], goals: [] })).toEqual([]);
  });
});
