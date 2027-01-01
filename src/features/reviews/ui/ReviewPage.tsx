import { useEffect, useState } from "react";
import { Check, Save } from "lucide-react";
import { taskRepository } from "../../tasks/data/taskRepository";
import { localDate, type Task } from "../../tasks/domain/task";
import { habitRepository } from "../../habits/data/habitRepository";
import { habitEntrySucceeded, type Habit, type HabitEntry } from "../../habits/domain/habit";
import type { FocusSession } from "../../focus/domain/focusSession";
import { reviewRepository } from "../data/reviewRepository";
import { planningRepository } from "../../planning/data/planningRepository";
import { weekStart } from "../../planning/domain/planning";
import { database } from "../../../core/database/database";
import { dateIsInReviewPeriod, reviewPeriod } from "../domain/reviewPeriod";
import { areaReviewMetrics, focusTrend, habitTrend, projectReviewMetrics } from "../domain/reviewMetrics";
import type { LocalDateKey } from "../../../core/domain/entity";

export function ReviewPage() {
  const [type, setType] = useState<"daily" | "weekly" | "monthly">("daily"); const [tasks, setTasks] = useState<Task[]>([]); const [habits, setHabits] = useState<Habit[]>([]); const [entries, setEntries] = useState<HabitEntry[]>([]); const [sessions, setSessions] = useState<FocusSession[]>([]); const [weeklyOutcomes, setWeeklyOutcomes] = useState<Awaited<ReturnType<typeof planningRepository.outcomes>>>([]); const [goals, setGoals] = useState<Awaited<ReturnType<typeof planningRepository.goals>>>([]); const [projects, setProjects] = useState<Awaited<ReturnType<typeof planningRepository.projects>>>([]); const [areas, setAreas] = useState<Awaited<ReturnType<typeof planningRepository.areas>>>([]); const [note, setNote] = useState(""); const [saved, setSaved] = useState(false);
  const now = localDate(); const range = reviewPeriod(type, now as LocalDateKey); const period = range.key;
  useEffect(() => {
    let active = true;
    void Promise.all([taskRepository.all(), habitRepository.all(), planningRepository.goals(), planningRepository.projects(), planningRepository.areas()]).then(([t, h, allGoals, allProjects, allAreas]) => {
      if (!active) return;
      setTasks(t); setHabits(h);
      setGoals(allGoals.filter((goal) => !goal.deletedAt)); setProjects(allProjects.filter((project) => !project.deletedAt));
      setAreas(allAreas.filter((area) => !area.deletedAt));
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    const from = new Date(range.from + "T00:00:00");
    const through = new Date(range.through + "T00:00:00");
    through.setDate(through.getDate() + 1);
    const outcomes = type === "weekly"
      ? database.weeklyPlans.where("weekStartDate").equals(weekStart(range.from)).first().then((plan) => plan
        ? database.weeklyOutcomes.where("weeklyPlanId").equals(plan.id).toArray()
        : [])
      : Promise.resolve([]);
    void Promise.all([
      database.habitEntries.where("localDate").between(range.from, range.through, true, true).toArray(),
      database.focusSessions.where("startedAt").between(from.toISOString(), through.toISOString(), true, false).toArray(),
      reviewRepository.get(type, period),
      outcomes,
    ]).then(([periodEntries, periodSessions, review, periodOutcomes]) => {
      if (!active) return;
      setEntries(periodEntries); setSessions(periodSessions); setNote(review?.note ?? "");
      setWeeklyOutcomes(periodOutcomes.filter((outcome) => !outcome.deletedAt));
      setSaved(false);
    });
    return () => { active = false; };
  }, [type, period, range.from, range.through]);
  const done = tasks.filter((task) => !task.deletedAt && task.status === "completed" && task.completedAt && dateIsInReviewPeriod(localDate(new Date(task.completedAt)), range)).length;
  const focus = sessions.filter((session) => !session.deletedAt).reduce((sum, session) => sum + session.focusedSeconds, 0);
  const habitsById = new Map(habits.map((habit) => [habit.id, habit]));
  const checkedHabits = entries.filter((entry) => !entry.deletedAt).reduce((sum, entry) => {
    const habit = habitsById.get(entry.habitId);
    return sum + (habit && habitEntrySucceeded(habit, entry) ? 1 : 0);
  }, 0);
  const postponed = tasks.filter((task) => !task.deletedAt && task.status === "active" && task.scheduledDate && task.scheduledDate < now);
  const repeatedPostponements = tasks.filter((task) => !task.deletedAt && task.status === "active" && task.scheduledDate && task.rescheduleCount >= 2);
  const goalProgress = goals.filter((goal) => goal.status !== "abandoned" && goal.status !== "archived").map((goal) => {
    const linkedProjects = projects.filter((project) => project.goalId === goal.id && project.status !== "archived");
    const linkedProjectIds = new Set(linkedProjects.map((project) => project.id));
    const linkedTasks = tasks.filter((task) => !task.deletedAt && (task.goalId === goal.id || (task.projectId ? linkedProjectIds.has(task.projectId) : false)));
    const linkedHabits = habits.filter((habit) => !habit.deletedAt && habit.status !== "archived" && habit.goalId === goal.id);
    return { goal, done: linkedTasks.filter((task) => task.status === "completed").length, total: linkedTasks.length, projects: linkedProjects.length, habits: linkedHabits.length };
  });
  const areaProgress = areaReviewMetrics(tasks, habits, entries, areas, projects, range);
  const habitDailyTrend = habitTrend(entries, habits, range);
  const focusDailyTrend = focusTrend(sessions, range);
  const projectProgress = projectReviewMetrics(tasks, projects, range);
  return <>
    <div className="page-heading"><div><p className="eyebrow">Факты и мягкое подведение итогов</p><h1>Обзор</h1></div></div>
    <div className="settings-card"><label>Период<select value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="daily">Завершение дня</option><option value="weekly">Недельный обзор</option><option value="monthly">Месячный обзор</option></select></label><p>{range.from === range.through ? range.from : `${range.from} — ${range.through}`}</p><div className="section-head"><span>Выполнено дел</span><strong>{done}</strong></div><div className="section-head"><span>Успешных привычек</span><strong>{checkedHabits}</strong></div><div className="section-head"><span>Время фокуса</span><strong>{Math.floor(focus / 60)} мин</strong></div></div>
    <section className="section"><div className="section-head"><h2>Динамика привычек</h2><span>{checkedHabits} успешных отметок</span></div><p>Показаны только записи. День без отметки не считается пропуском.</p><div className="review-trend" role="list" aria-label="Динамика успешных отметок привычек">{habitDailyTrend.map((day) => <div className="review-trend-day" role="listitem" key={day.date} aria-label={`${day.date}: ${day.successful} успешных из ${day.recorded} записей`} title={`${day.date}: ${day.successful} успешных из ${day.recorded} записей`}><span className="review-trend-bar" style={{ height: `${Math.max(3, Math.min(32, day.successful * 8))}px` }} /><strong>{day.successful}</strong><small>{day.date.slice(-2)}</small></div>)}</div></section>
    {(type === "weekly" || type === "monthly") && <section className="section"><div className="section-head"><h2>Динамика Focus</h2><span>{Math.floor(focus / 60)} мин за период</span></div><div className="review-trend" role="list" aria-label="Динамика времени Focus">{focusDailyTrend.map((day) => { const minutes = Math.floor(day.focusedSeconds / 60); return <div className="review-trend-day" role="listitem" key={day.date} aria-label={`${day.date}: ${minutes} минут Focus`} title={`${day.date}: ${minutes} минут Focus`}><span className="review-trend-bar focus" style={{ height: `${Math.max(3, Math.min(32, minutes ? Math.ceil(minutes / 10) * 4 : 3))}px` }} /><strong>{minutes}</strong><small>{day.date.slice(-2)}</small></div>; })}</div></section>}
    {(type === "weekly" || type === "monthly") && <section className="section"><div className="section-head"><h2>Распределение по сферам</h2><span>{areaProgress.length}</span></div>{areaProgress.length ? areaProgress.map((area) => <div className="trash-row" key={area.id}><strong>{area.title}</strong><span>{area.completedTasks}/{area.plannedTasks} дел · {area.successfulHabitEntries}/{area.habitEntries} успешных отметок привычек</span></div>) : <div className="quiet-empty">За этот период пока нет дел или отметок привычек</div>}</section>}
    {type === "weekly" && <section className="section"><div className="section-head"><h2>Результаты недели</h2><span>{weeklyOutcomes.filter((outcome) => outcome.status === "achieved").length} / {weeklyOutcomes.filter((outcome) => outcome.status !== "dropped").length}</span></div>{weeklyOutcomes.length ? weeklyOutcomes.map((outcome) => { const goal = goals.find((item) => item.id === outcome.goalId); const project = projects.find((item) => item.id === outcome.projectId); return <div className="trash-row" key={outcome.id}><span><strong>{outcome.title}</strong>{(goal || project) && <small className="review-link-note">{[goal?.title, project?.title].filter(Boolean).join(" · ")}</small>}</span><span>{outcome.status === "achieved" ? "Достигнут" : outcome.status === "dropped" ? "Снят с плана" : "В работе"}</span></div>; }) : <div className="quiet-empty">Результаты недели пока не заданы. Их можно добавить в разделе «План».</div>}</section>}
    {(type === "weekly" || type === "monthly") && <section className="section"><div className="section-head"><h2>Продвижение целей</h2><span>{goalProgress.length}</span></div>{goalProgress.length ? goalProgress.map(({ goal, done: goalDone, total, projects: projectCount, habits: habitCount }) => <div className="trash-row" key={goal.id}><strong>{goal.title}</strong><span>{goalDone}/{total} дел · {projectCount} проектов · {habitCount} привычек · {goal.progressState === "not_started" ? "не начата" : goal.progressState === "in_progress" ? "в процессе" : goal.progressState === "near_done" ? "почти готово" : "достигнута"}</span></div>) : <div className="quiet-empty">Активных целей пока нет</div>}</section>}
    {(type === "weekly" || type === "monthly") && <section className="section"><div className="section-head"><h2>Движение по проектам</h2><span>{projectProgress.length}</span></div>{projectProgress.length ? projectProgress.map(({ project, plannedTasks, completedTasks, completedInPeriod, nextAction }) => <div className="trash-row" key={project.id}><strong>{project.title}</strong><span>{completedTasks} выполнено всего · {completedInPeriod} за период · {plannedTasks} запланировано{nextAction ? ` · Следующее: ${nextAction}` : ""}</span></div>) : <div className="quiet-empty">Проектов пока нет</div>}</section>}
    <section className="section"><div className="section-head"><h2>Часто переносились</h2><span>{repeatedPostponements.length}</span></div>{repeatedPostponements.length > 0 ? <>{repeatedPostponements.slice(0, 5).map((task) => <div className="settings-card" key={task.id}><strong>{task.title}</strong><p>Переносили {task.rescheduleCount} раза. Можно выбрать новый день или оставить дело во входящих.</p><div className="focus-actions"><button className="secondary-button" onClick={async () => { await taskRepository.update(task.id, { scheduledDate: now, someday: false }); setTasks(await taskRepository.all()); }}>На сегодня</button><button className="secondary-button" onClick={async () => { await taskRepository.update(task.id, { scheduledDate: null, someday: false }); setTasks(await taskRepository.all()); }}>Во входящие</button></div></div>)}</> : <div className="quiet-empty">Пока нет дел, которые переносились несколько раз</div>}</section>
    <section className="section"><div className="section-head"><h2>Что переносится</h2><span>{postponed.length}</span></div>{postponed.length > 0 ? <><p>Эти дела запланированы раньше сегодняшнего дня. Выбери для каждого следующий шаг.</p>{postponed.slice(0, 5).map((task) => <div className="trash-row" key={task.id}><span>{task.title}</span><button className="secondary-button" onClick={async () => { await taskRepository.update(task.id, { scheduledDate: now, someday: false }); setTasks(await taskRepository.all()); }}>Сегодня</button><button className="secondary-button" onClick={async () => { await taskRepository.update(task.id, { scheduledDate: null, someday: false }); setTasks(await taskRepository.all()); }}>Во входящие</button></div>)}</> : <div className="quiet-empty">Просроченных планов нет</div>}</section>
    <section className="settings-card"><h2>{type === "daily" ? "Как прошёл день?" : type === "weekly" ? "Как прошла неделя?" : "Каким был месяц?"}</h2><p>Что получилось? Что стоит упростить или перенести дальше?</p><textarea aria-label="Заметка к обзору" rows={5} value={note} onChange={(e) => { setNote(e.target.value); setSaved(false); }} placeholder="Несколько слов для себя" /><button className="primary-button" onClick={async () => { await reviewRepository.save(type, period, note); if (type === "weekly") { const plan = await database.weeklyPlans.where("weekStartDate").equals(weekStart(range.from)).first(); if (plan) await planningRepository.updateWeeklyPlan(plan, { reviewedAt: new Date().toISOString() }); } setSaved(true); }}><Save size={16} /> {saved ? "Сохранено" : "Сохранить обзор"}</button>{saved && <span role="status"><Check size={14} /> Обзор сохранён на этом устройстве</span>}</section>
  </>;
}
