import { inboxTasks, todayTasks, type Task } from "../../tasks/domain/task";

export const todayService = {
  inbox: inboxTasks,
  forDate(tasks: Task[], date: string) {
    return todayTasks(tasks, date);
  },
  progress(tasks: Task[]) {
    const total = tasks.length;
    const done = tasks.filter((task) => task.status === "completed").length;
    return { done, total };
  },
  nextAction(tasks: Task[], date: string, currentTime = "00:00", deferredIds: readonly string[] = []): { task: Task; reason: string; next: Task | null } | null {
    const candidates = tasks.filter((task) => !task.deletedAt && task.status === "active" && task.scheduledDate === date);
    candidates.sort((a, b) => {
      if (a.isDailyHighlight !== b.isDailyHighlight) return a.isDailyHighlight ? -1 : 1;
      const deadlineA = a.deadline ?? "9999-12-31"; const deadlineB = b.deadline ?? "9999-12-31";
      if (deadlineA !== deadlineB) return deadlineA.localeCompare(deadlineB);
      const timeA = a.scheduledTime ?? "99:99"; const timeB = b.scheduledTime ?? "99:99";
      if (timeA !== timeB) return timeA.localeCompare(timeB);
      if (a.order !== b.order) return a.order - b.order;
      const priority = { high: 0, medium: 1, low: 2, none: 3 };
      return priority[a.priority] - priority[b.priority];
    });
    const deferred = new Set(deferredIds);
    const visibleCandidates = candidates.filter((candidate) => !deferred.has(candidate.id));
    const ranked = visibleCandidates.length ? visibleCandidates : candidates;
    const task = ranked[0];
    if (!task) return null;
    const reason = task.isDailyHighlight ? "Это дело отмечено как главное на сегодня."
      : task.deadline === date ? "У этой задачи сегодня дедлайн."
      : task.scheduledTime && task.scheduledTime <= currentTime ? `Назначенное время ${task.scheduledTime} уже наступило.`
      : task.scheduledTime ? `Следующее назначенное время — ${task.scheduledTime}.`
      : task.priority === "high" ? "У этой задачи высокий приоритет."
      : "Это следующее дело по твоему порядку на сегодня.";
    const deferredNext = candidates.find((candidate) => deferred.has(candidate.id)) ?? null;
    return { task, reason, next: ranked[1] ?? (candidates.length > 1 ? deferredNext : null) };
  },
};
