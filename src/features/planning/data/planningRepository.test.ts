import { afterEach, describe, expect, it } from "vitest";
import { database } from "../../../core/database/database";
import { planningRepository } from "./planningRepository";

const clear = async () => {
  await Promise.all([
    database.weeklyOutcomes.clear(),
    database.weeklyPlans.clear(),
    database.goals.clear(),
    database.projects.clear(),
    database.areas.clear(),
    database.syncOperations.clear(),
  ]);
};

afterEach(clear);

describe("planning repository", () => {
  it("stores weekly outcome links and updates them without losing the result", async () => {
    const plan = await planningRepository.planFor("2026-09-28");
    const goal = await planningRepository.createGoal("Запустить практику");
    const project = await planningRepository.createProject("Подготовить сайт", goal.id);

    const outcome = await planningRepository.addOutcome(plan.id, "Опубликовать первую страницу", goal.id, project.id);
    expect(outcome).toMatchObject({ goalId: goal.id, projectId: project.id, status: "active" });

    const updated = await planningRepository.updateOutcome(outcome, { title: "Опубликовать сайт", status: "achieved" });
    expect(updated).toMatchObject({ title: "Опубликовать сайт", goalId: goal.id, projectId: project.id, status: "achieved" });
    expect((await database.weeklyOutcomes.get(outcome.id))?.goalId).toBe(goal.id);
  });

  it("persists the weekly note independently from weekly outcomes", async () => {
    const plan = await planningRepository.planFor("2026-09-28");
    await planningRepository.addOutcome(plan.id, "Главный результат");
    const saved = await planningRepository.updateWeeklyPlan(plan, { note: "Не распыляться на второстепенное" });

    expect(saved.note).toBe("Не распыляться на второстепенное");
    expect((await planningRepository.planFor("2026-09-28")).note).toBe("Не распыляться на второстепенное");
    expect(await database.weeklyOutcomes.where("weeklyPlanId").equals(plan.id).count()).toBe(1);
  });
});
