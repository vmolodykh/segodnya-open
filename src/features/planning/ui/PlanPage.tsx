import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useSearchParams } from "react-router-dom";
import { CalendarDays, Check, ChevronDown, ChevronUp, Pencil, Plus } from "lucide-react";
import { planningRepository } from "../data/planningRepository";
import { weekStart } from "../domain/planning";
import { taskRepository } from "../../tasks/data/taskRepository";
import { localDate, type Task } from "../../tasks/domain/task";
import { habitRepository } from "../../habits/data/habitRepository";
import { isHabitScheduledOn } from "../../habits/domain/habit";
import { formatLocalDate } from "../../../shared/dates/formatLocalDate";
import type { LocalDateKey } from "../../../core/domain/entity";
import { database } from "../../../core/database/database";

function shiftDay(key: string, delta: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, month - 1, day + delta, 12);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function shiftMonth(key: string, delta: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const target = new Date(year, month - 1 + delta, 1, 12);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
  target.setDate(Math.min(day, lastDay));
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}-${String(target.getDate()).padStart(2, "0")}`;
}

function minutesLabel(minutes: number): string {
  if (!minutes) return "0 мин";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours} ч${rest ? ` ${rest} мин` : ""}` : `${rest} мин`;
}

export function PlanPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = localDate();
  const [day, setDay] = useState(today);
  const weekKey = weekStart(day as LocalDateKey);

  const planData = useLiveQuery(async () => {
    const plan = await database.weeklyPlans.where("weekStartDate").equals(weekKey).first();
    const [allTasks, allOutcomes, allGoals, allProjects, allAreas, allHabits] = await Promise.all([
      taskRepository.all(),
      planningRepository.outcomes(),
      planningRepository.goals(),
      planningRepository.projects(),
      planningRepository.areas(),
      habitRepository.all(),
    ]);
    return {
      plan: plan ?? null,
      tasks: allTasks.filter((task) => !task.deletedAt),
      outcomes: allOutcomes.filter((outcome) => outcome.weeklyPlanId === plan?.id),
      goals: allGoals.filter((goal) => !goal.deletedAt),
      projects: allProjects.filter((project) => !project.deletedAt),
      areas: allAreas.filter((area) => !area.deletedAt).sort((a, b) => a.order - b.order),
      habits: allHabits.filter((habit) => !habit.deletedAt),
    };
  }, [weekKey], {
    plan: null,
    tasks: [] as Task[],
    outcomes: [] as Awaited<ReturnType<typeof planningRepository.outcomes>>,
    goals: [] as Awaited<ReturnType<typeof planningRepository.goals>>,
    projects: [] as Awaited<ReturnType<typeof planningRepository.projects>>,
    areas: [] as Awaited<ReturnType<typeof planningRepository.areas>>,
    habits: [] as Awaited<ReturnType<typeof habitRepository.all>>,
  });

  const { plan, tasks, outcomes, goals, projects, areas, habits } = planData;
  const planId = plan?.id ?? "";
  const [title, setTitle] = useState("");
  const [editingOutcomeId, setEditingOutcomeId] = useState<string | null>(null);
  const [outcomeDraft, setOutcomeDraft] = useState("");
  const [outcomeGoalId, setOutcomeGoalId] = useState("");
  const [outcomeProjectId, setOutcomeProjectId] = useState("");
  const [newOutcomeGoalId, setNewOutcomeGoalId] = useState("");
  const [newOutcomeProjectId, setNewOutcomeProjectId] = useState("");
  const [weekNote, setWeekNote] = useState("");
  const [weekNoteSaved, setWeekNoteSaved] = useState(false);

  const rawTab = searchParams.get("tab");
  const tab: "week" | "calendar" | "goals" | "projects" | "areas" =
    rawTab === "calendar" || rawTab === "goals" || rawTab === "projects" || rawTab === "areas"
      ? rawTab
      : "week";

  const [goalLink, setGoalLink] = useState("");
  const [areaLink, setAreaLink] = useState("");
  const [areaIcon, setAreaIcon] = useState("◯");
  const [areaOrder, setAreaOrder] = useState(0);
  const [editing, setEditing] = useState<{ kind: "goal" | "project" | "area"; id: string } | null>(null);
  const [projectCompletion, setProjectCompletion] = useState<{ projectId: string; taskIds: string[]; targetProjectId: string } | null>(null);
  const [editDraft, setEditDraft] = useState({
    title: "",
    description: "",
    desiredOutcome: "",
    why: "",
    goalId: "",
    areaId: "",
    date: "",
    icon: "◯",
    order: 1,
  });

  useEffect(() => {
    void planningRepository.planFor(weekKey);
  }, [weekKey]);

  useEffect(() => {
    setWeekNote(plan?.note ?? "");
    setWeekNoteSaved(false);
  }, [plan?.id]);

  const week = useMemo(
    () => Array.from({ length: 7 }, (_, index) => shiftDay(weekStart(day as LocalDateKey), index)),
    [day],
  );
  const monthDays = useMemo(() => {
    const [year, month] = day.split("-").map(Number);
    const first = `${year}-${String(month).padStart(2, "0")}-01`;
    const offset = (new Date(year, month - 1, 1, 12).getDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, index) => shiftDay(first, index - offset));
  }, [day]);
  const monthTitle = formatLocalDate(`${day.slice(0, 7)}-01`, "LLLL yyyy");

  const dayTasks = tasks
    .filter((task) => task.status === "active" && task.scheduledDate === day)
    .sort((a, b) => a.order - b.order);
  const dayDeadlineTasks = tasks
    .filter((task) => task.status === "active" && task.deadline === day)
    .sort((a, b) => a.order - b.order);
  const dayHabits = habits
    .filter((habit) => habit.status === "active" && isHabitScheduledOn(habit, day as LocalDateKey))
    .sort((a, b) => a.order - b.order);
  const dayProjectDeadlines = projects
    .filter((project) => project.status !== "completed" && project.status !== "archived" && project.deadline === day)
    .sort((a, b) => a.title.localeCompare(b.title, "ru"));

  const weekStats = useMemo(() => week.map((date) => {
    const scheduled = tasks.filter((task) => task.status === "active" && task.scheduledDate === date);
    const minutes = scheduled.reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0);
    return { date, count: scheduled.length, minutes };
  }), [tasks, week]);
  const weekMinutes = weekStats.reduce((sum, item) => sum + item.minutes, 0);
  const overloadedDays = weekStats.filter((item) => item.minutes > 8 * 60);

  const addOutcome = async () => {
    if (!title.trim() || !planId) return;
    await planningRepository.addOutcome(planId, title.trim(), newOutcomeGoalId || null, newOutcomeProjectId || null);
    setTitle("");
    setNewOutcomeGoalId("");
    setNewOutcomeProjectId("");
  };

  const visibleOutcomes = outcomes.filter((outcome) => !outcome.deletedAt).sort((a, b) => a.order - b.order);
  const plannedOutcomes = visibleOutcomes.filter((outcome) => outcome.status !== "dropped");
  const achievedOutcomes = plannedOutcomes.filter((outcome) => outcome.status === "achieved").length;

  const startOutcomeEdit = (outcome: (typeof visibleOutcomes)[number]) => {
    setEditingOutcomeId(outcome.id);
    setOutcomeDraft(outcome.title);
    setOutcomeGoalId(outcome.goalId ?? "");
    setOutcomeProjectId(outcome.projectId ?? "");
  };

  const saveOutcome = async () => {
    const outcome = visibleOutcomes.find((item) => item.id === editingOutcomeId);
    if (!outcome || !outcomeDraft.trim()) return;
    await planningRepository.updateOutcome(outcome, {
      title: outcomeDraft.trim(),
      goalId: outcomeGoalId || null,
      projectId: outcomeProjectId || null,
    });
    setEditingOutcomeId(null);
    setOutcomeDraft("");
    setOutcomeGoalId("");
    setOutcomeProjectId("");
  };

  const moveOutcome = async (index: number, direction: -1 | 1) => {
    const other = visibleOutcomes[index + direction];
    const current = visibleOutcomes[index];
    if (!current || !other) return;
    await Promise.all([
      planningRepository.updateOutcome(current, { order: other.order }),
      planningRepository.updateOutcome(other, { order: current.order }),
    ]);
  };

  const addEntity = async (kind: "goal" | "project" | "area") => {
    if (!title.trim()) return;
    if (kind === "goal") await planningRepository.createGoal(title.trim(), areaLink || null);
    if (kind === "project") await planningRepository.createProject(title.trim(), goalLink || null, areaLink || null);
    if (kind === "area") await planningRepository.createArea(title.trim(), areaIcon.trim() || "◯", areaOrder || areas.length + 1);
    setTitle("");
    if (kind === "area") {
      setAreaIcon("◯");
      setAreaOrder(areas.length + 2);
    }
  };

  const editGoal = (goal: (typeof goals)[number]) => {
    setEditing({ kind: "goal", id: goal.id });
    setEditDraft({
      title: goal.title,
      description: "",
      desiredOutcome: goal.desiredOutcome,
      why: goal.why,
      goalId: "",
      areaId: goal.areaId ?? "",
      date: goal.targetDate ?? "",
      icon: "◯",
      order: 1,
    });
  };

  const editProject = (project: (typeof projects)[number]) => {
    setEditing({ kind: "project", id: project.id });
    setEditDraft({
      title: project.title,
      description: project.description,
      desiredOutcome: "",
      why: "",
      goalId: project.goalId ?? "",
      areaId: project.areaId ?? "",
      date: project.deadline ?? "",
      icon: "◯",
      order: 1,
    });
  };

  const editArea = (area: (typeof areas)[number]) => {
    setEditing({ kind: "area", id: area.id });
    setEditDraft({
      title: area.title,
      description: "",
      desiredOutcome: "",
      why: "",
      goalId: "",
      areaId: "",
      date: "",
      icon: area.icon,
      order: area.order,
    });
  };

  const saveEntity = async () => {
    if (!editing || !editDraft.title.trim()) return;
    if (editing.kind === "goal") {
      const entity = goals.find((item) => item.id === editing.id);
      if (entity) {
        await planningRepository.updateGoal(entity, {
          title: editDraft.title.trim(),
          desiredOutcome: editDraft.desiredOutcome.trim(),
          why: editDraft.why.trim(),
          areaId: editDraft.areaId || null,
          targetDate: (editDraft.date || null) as LocalDateKey | null,
        });
      }
    }
    if (editing.kind === "project") {
      const entity = projects.find((item) => item.id === editing.id);
      if (entity) {
        await planningRepository.updateProject(entity, {
          title: editDraft.title.trim(),
          description: editDraft.description.trim(),
          goalId: editDraft.goalId || null,
          areaId: editDraft.areaId || null,
          deadline: (editDraft.date || null) as LocalDateKey | null,
        });
      }
    }
    if (editing.kind === "area") {
      const entity = areas.find((item) => item.id === editing.id);
      if (entity) {
        await planningRepository.updateArea(entity, {
          title: editDraft.title.trim(),
          icon: editDraft.icon.trim() || "◯",
          order: Math.max(1, editDraft.order),
        });
      }
    }
    setEditing(null);
  };

  const move = async (task: Task, date: string | null) => {
    await taskRepository.update(task.id, { scheduledDate: date as Task["scheduledDate"], someday: false });
  };

  const completeProject = async (projectId: string, strategy: "complete" | "move" | "unlink") => {
    const project = projects.find((item) => item.id === projectId);
    const pending = projectCompletion?.projectId === projectId
      ? projectCompletion.taskIds.map((id) => tasks.find((task) => task.id === id)).filter((task): task is Task => Boolean(task && task.status === "active" && !task.deletedAt))
      : tasks.filter((task) => task.projectId === projectId && task.status === "active" && !task.deletedAt);
    if (!project) return;
    if (strategy === "complete") {
      for (const task of pending) {
        if (task.recurrenceRule) await taskRepository.update(task.id, { recurrenceRule: null });
        await taskRepository.complete(task.id);
      }
    } else if (strategy === "move") {
      const targetProjectId = projectCompletion?.targetProjectId;
      if (!targetProjectId || targetProjectId === projectId) return;
      for (const task of pending) await taskRepository.update(task.id, { projectId: targetProjectId });
    } else {
      for (const task of pending) await taskRepository.update(task.id, { projectId: null });
    }
    await planningRepository.updateProject(project, { status: "completed", completedAt: new Date().toISOString() });
    setProjectCompletion(null);
  };

  const requestProjectStatus = async (project: (typeof projects)[number], status: (typeof projects)[number]["status"]) => {
    if (status !== "completed") {
      await planningRepository.updateProject(project, { status, completedAt: null });
      return;
    }
    const pending = tasks.filter((task) => task.projectId === project.id && task.status === "active" && !task.deletedAt);
    if (!pending.length) {
      await planningRepository.updateProject(project, { status: "completed", completedAt: new Date().toISOString() });
      return;
    }
    setProjectCompletion({
      projectId: project.id,
      taskIds: pending.map((task) => task.id),
      targetProjectId: projects.find((item) => item.id !== project.id && item.status === "active")?.id ?? "",
    });
  };

  const workload = dayTasks.reduce((total, task) => total + (task.estimatedMinutes ?? 0), 0);
  const activeGoals = goals.filter((goal) => goal.status === "active");
  const activeProjects = projects.filter((project) => project.status === "active");
  const activeAreas = areas.filter((area) => !area.archived);
  const goalChoices = (selectedId: string) => goals.filter((goal) => goal.status === "active" || goal.id === selectedId);
  const projectChoices = (selectedId: string) => projects.filter((project) => project.status === "active" || project.id === selectedId);
  const areaChoices = (selectedId: string) => areas.filter((area) => !area.archived || area.id === selectedId);
  const missingEditGoal = editDraft.goalId && !goals.some((goal) => goal.id === editDraft.goalId) ? editDraft.goalId : null;
  const missingEditArea = editDraft.areaId && !areas.some((area) => area.id === editDraft.areaId) ? editDraft.areaId : null;
  const goalLabel = (goal: (typeof goals)[number]) => goal.status === "active"
    ? goal.title
    : `${goal.title} · ${goal.status === "paused" ? "на паузе" : goal.status === "achieved" ? "достигнута" : goal.status === "archived" ? "в архиве" : "завершена"}`;
  const areaLabel = (area: (typeof areas)[number]) => area.archived ? `${area.title} · в архиве` : area.title;
  const outcomeLinkLabel = (outcome: (typeof visibleOutcomes)[number]) => {
    const project = projects.find((item) => item.id === outcome.projectId);
    const goal = goals.find((item) => item.id === outcome.goalId);
    if (project && goal) return `${goal.title} · ${project.title}`;
    return project?.title ?? goal?.title ?? "";
  };

  return <>
    <div className="page-heading">
      <div><p className="eyebrow">Неделя · календарь · направления</p><h1>План</h1></div>
      <CalendarDays />
    </div>

    <div className="settings-card">
      <div className="menu-reorder">
        {(["week", "calendar", "goals", "projects", "areas"] as const).map((item) => (
          <button
            className={tab === item ? "secondary-button" : "text-button"}
            key={item}
            onClick={() => setSearchParams({ tab: item }, { replace: true })}
          >
            {({ week: "Неделя", calendar: "Календарь", goals: "Цели", projects: "Проекты", areas: "Сферы" })[item]}
          </button>
        ))}
      </div>
    </div>

    {(tab === "week" || tab === "calendar") && <>
      <section className="section">
        <div className="section-head">
          <button className="icon-button" aria-label={tab === "week" ? "Предыдущая неделя" : "Предыдущий месяц"} onClick={() => setDay(tab === "week" ? shiftDay(day, -7) : shiftMonth(day, -1))}>‹</button>
          <h2>{tab === "week" ? `${formatLocalDate(week[0], "d MMM")} — ${formatLocalDate(week[6], "d MMM yyyy")}` : monthTitle}</h2>
          <button className="icon-button" aria-label={tab === "week" ? "Следующая неделя" : "Следующий месяц"} onClick={() => setDay(tab === "week" ? shiftDay(day, 7) : shiftMonth(day, 1))}>›</button>
        </div>

        {tab === "week" ? (
          <div className="week-strip">
            {weekStats.map(({ date, count, minutes }) => (
              <button key={date} className={`secondary-button ${day === date ? "active" : ""}`} onClick={() => setDay(date)}>
                <span>{formatLocalDate(date, "EEE d")}</span>
                <small>{count ? `${count} · ${minutesLabel(minutes)}` : "свободно"}</small>
              </button>
            ))}
          </div>
        ) : (
          <div className="calendar-grid" aria-label="Календарь месяца">
            <div className="calendar-weekdays" aria-hidden="true">
              {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((name) => <span key={name}>{name}</span>)}
            </div>
            <div className="calendar-days">
              {monthDays.map((date) => {
                const scheduled = tasks.filter((task) => task.status === "active" && task.scheduledDate === date).length;
                const deadlines = tasks.filter((task) => task.status === "active" && task.deadline === date).length;
                const dueHabits = habits.filter((habit) => habit.status === "active" && isHabitScheduledOn(habit, date as LocalDateKey)).length;
                const projectDeadlines = projects.filter((project) => project.status !== "completed" && project.status !== "archived" && project.deadline === date).length;
                const ariaSummary = [
                  scheduled ? `${scheduled} дел` : "",
                  deadlines ? `${deadlines} дедлайнов` : "",
                  dueHabits ? `${dueHabits} привычек` : "",
                  projectDeadlines ? `${projectDeadlines} сроков проектов` : "",
                ].filter(Boolean).join(", ");
                return (
                  <button
                    type="button"
                    key={date}
                    aria-label={`${formatLocalDate(date, "EEEE d MMMM yyyy")}${ariaSummary ? `: ${ariaSummary}` : ""}`}
                    aria-pressed={day === date}
                    className={`calendar-day ${day === date ? "active" : ""} ${date.slice(0, 7) !== day.slice(0, 7) ? "outside-month" : ""}`}
                    onClick={() => setDay(date)}
                  >
                    <span>{Number(date.slice(-2))}</span>
                    <span className="calendar-markers" aria-hidden="true">
                      {scheduled > 0 && <small className="calendar-marker">{scheduled}д</small>}
                      {deadlines > 0 && <small className="calendar-marker deadline">{deadlines}!</small>}
                      {dueHabits > 0 && <small className="calendar-marker habit">{dueHabits}п</small>}
                      {projectDeadlines > 0 && <small className="calendar-marker project">{projectDeadlines}пр</small>}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="section-head">
          <h2>{formatLocalDate(day, "EEEE, d MMMM")}</h2>
          <span>{dayTasks.length} дел · {workload ? minutesLabel(workload) : "оценка не задана"}</span>
        </div>
        {dayTasks.map((task) => (
          <article className="trash-row" key={task.id}>
            <span>{task.title}</span>
            <input aria-label={`Перенести ${task.title}`} type="date" value={task.scheduledDate ?? ""} onChange={(event) => void move(task, event.target.value || null)} />
            <button className="icon-button" aria-label={`Вернуть во входящие ${task.title}`} onClick={() => void move(task, null)}>↩</button>
          </article>
        ))}
        {!dayTasks.length && <div className="quiet-empty">На эту дату дел пока нет</div>}

        {(dayDeadlineTasks.length > 0 || dayHabits.length > 0 || dayProjectDeadlines.length > 0) && (
          <div className="calendar-day-details">
            {dayDeadlineTasks.length > 0 && <div><strong>Дедлайны</strong>{dayDeadlineTasks.map((task) => <span key={task.id}>{task.title}</span>)}</div>}
            {dayHabits.length > 0 && <div><strong>Привычки</strong>{dayHabits.map((habit) => <span key={habit.id}>{habit.title}</span>)}</div>}
            {dayProjectDeadlines.length > 0 && <div><strong>Сроки проектов</strong>{dayProjectDeadlines.map((project) => <span key={project.id}>{project.title}</span>)}</div>}
          </div>
        )}
      </section>

      {tab === "week" && <>
        <section className="settings-card">
          <div className="section-head"><h2>Нагрузка недели</h2><strong>{minutesLabel(weekMinutes)}</strong></div>
          <p>{overloadedDays.length ? `Перегружено дней: ${overloadedDays.length}. Ориентир перегруза — больше 8 часов оценённого времени.` : "По оценкам длительности явного перегруза больше 8 часов в день нет."}</p>
          <div className="week-workload" role="list" aria-label="Нагрузка по дням недели">
            {weekStats.map((item) => <button type="button" className={item.minutes > 480 ? "week-workload-day overloaded" : "week-workload-day"} key={item.date} onClick={() => setDay(item.date)}><strong>{formatLocalDate(item.date, "EEE d")}</strong><span>{item.count} дел</span><span>{minutesLabel(item.minutes)}</span></button>)}
          </div>
        </section>

        <section className="section">
          <div className="section-head"><h2>Результаты недели</h2><span>{achievedOutcomes}/{plannedOutcomes.length}</span></div>
          <p className="quiet-empty">Ориентир — 3–5 результатов недели. Можно связать результат с целью или проектом, но это не обязательно.</p>
          {plannedOutcomes.length > 5 && <p role="status">На неделю выбрано больше пяти результатов. Возможно, стоит оставить только действительно важное.</p>}
          <div className="capture-box">
            <input placeholder="Что важно завершить на этой неделе?" aria-label="Новый результат недели" value={title} onChange={(event) => setTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void addOutcome(); }} />
            <button aria-label="Добавить результат" disabled={!planId} onClick={() => void addOutcome()}><Plus /></button>
          </div>
          <div className="field-grid weekly-outcome-links">
            <label className="field-label">Цель<select aria-label="Цель результата недели" value={newOutcomeGoalId} onChange={(event) => setNewOutcomeGoalId(event.target.value)}><option value="">Без цели</option>{activeGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select></label>
            <label className="field-label">Проект<select aria-label="Проект результата недели" value={newOutcomeProjectId} onChange={(event) => setNewOutcomeProjectId(event.target.value)}><option value="">Без проекта</option>{activeProjects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select></label>
          </div>
          {visibleOutcomes.map((outcome, index) => (
            <div className={`weekly-outcome ${outcome.status === "dropped" ? "dropped" : ""}`} key={outcome.id}>
              <button
                className={`task-check ${outcome.status === "achieved" ? "checked" : ""}`}
                aria-label={`${outcome.status === "achieved" ? "Снять отметку" : "Отметить"}: ${outcome.title}`}
                disabled={outcome.status === "dropped"}
                onClick={() => void planningRepository.updateOutcome(outcome, { status: outcome.status === "achieved" ? "active" : "achieved" })}
              >
                {outcome.status === "achieved" && <Check size={16} />}
              </button>
              {editingOutcomeId === outcome.id ? (
                <form className="weekly-outcome-edit" onSubmit={(event) => { event.preventDefault(); void saveOutcome(); }}>
                  <input aria-label={`Название результата недели ${outcome.title}`} value={outcomeDraft} onChange={(event) => setOutcomeDraft(event.target.value)} required />
                  <select aria-label={`Цель результата ${outcome.title}`} value={outcomeGoalId} onChange={(event) => setOutcomeGoalId(event.target.value)}><option value="">Без цели</option>{goalChoices(outcomeGoalId).map((goal) => <option key={goal.id} value={goal.id}>{goalLabel(goal)}</option>)}</select>
                  <select aria-label={`Проект результата ${outcome.title}`} value={outcomeProjectId} onChange={(event) => setOutcomeProjectId(event.target.value)}><option value="">Без проекта</option>{projectChoices(outcomeProjectId).map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select>
                  <button className="secondary-button" type="submit">Сохранить</button>
                  <button className="text-button" type="button" onClick={() => { setEditingOutcomeId(null); setOutcomeDraft(""); }}>Отмена</button>
                </form>
              ) : <>
                <span className="weekly-outcome-title">
                  {outcome.title}
                  {outcomeLinkLabel(outcome) && <small>{outcomeLinkLabel(outcome)}</small>}
                  {outcome.status === "dropped" && <small>Снят с плана</small>}
                </span>
                <div className="weekly-outcome-actions">
                  <button className="icon-button" aria-label={`Выше: ${outcome.title}`} disabled={index === 0} onClick={() => void moveOutcome(index, -1)}><ChevronUp size={17} /></button>
                  <button className="icon-button" aria-label={`Ниже: ${outcome.title}`} disabled={index === visibleOutcomes.length - 1} onClick={() => void moveOutcome(index, 1)}><ChevronDown size={17} /></button>
                  <button className="icon-button" aria-label={`Изменить результат: ${outcome.title}`} onClick={() => startOutcomeEdit(outcome)}><Pencil size={15} /></button>
                  <button className="text-button" aria-label={`${outcome.status === "dropped" ? "Вернуть" : "Снять"} результат: ${outcome.title}`} onClick={() => void planningRepository.updateOutcome(outcome, { status: outcome.status === "dropped" ? "active" : "dropped" })}>{outcome.status === "dropped" ? "Вернуть" : "Снять"}</button>
                </div>
              </>}
            </div>
          ))}
        </section>

        <section className="settings-card">
          <h2>Заметка недели</h2>
          <p>Коротко: на чём держать внимание, чего не тащить в эту неделю, что важно помнить.</p>
          <textarea aria-label="Заметка недели" rows={4} value={weekNote} onChange={(event) => { setWeekNote(event.target.value); setWeekNoteSaved(false); }} placeholder="Несколько ориентиров на неделю" />
          <button className="secondary-button" disabled={!plan} onClick={async () => { if (!plan) return; await planningRepository.updateWeeklyPlan(plan, { note: weekNote }); setWeekNoteSaved(true); }}>{weekNoteSaved ? "Сохранено" : "Сохранить заметку"}</button>
        </section>
      </>}
    </>}

    {tab !== "week" && tab !== "calendar" && (
      <section className="section">
        <div className="section-head"><h2>{{ goals: "Цели", projects: "Проекты", areas: "Сферы" }[tab]}</h2></div>
        <div className="capture-box">
          <input aria-label="Название" placeholder={{ goals: "Какого результата ты хочешь?", projects: "Название проекта", areas: "Название сферы" }[tab]} value={title} onChange={(event) => setTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void addEntity(tab === "goals" ? "goal" : tab === "projects" ? "project" : "area"); }} />
          <button aria-label="Добавить" onClick={() => void addEntity(tab === "goals" ? "goal" : tab === "projects" ? "project" : "area")}><Plus /></button>
        </div>

        {(tab === "goals" || tab === "projects") && (
          <div className="field-grid">
            {tab === "projects" && <label className="field-label">Связать с целью<select aria-label="Цель проекта" value={goalLink} onChange={(event) => setGoalLink(event.target.value)}><option value="">Без цели</option>{activeGoals.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>}
            <label className="field-label">Сфера<select aria-label="Сфера цели" value={areaLink} onChange={(event) => setAreaLink(event.target.value)}><option value="">Без сферы</option>{activeAreas.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
          </div>
        )}

        {tab === "areas" && (
          <div className="field-grid">
            <label className="field-label">Значок<input aria-label="Значок сферы" maxLength={8} value={areaIcon} onChange={(event) => setAreaIcon(event.target.value)} /></label>
            <label className="field-label">Порядок<input aria-label="Порядок сферы" type="number" min="1" value={areaOrder || areas.length + 1} onChange={(event) => setAreaOrder(Math.max(1, Number(event.target.value)))} /></label>
          </div>
        )}

        {tab === "goals" && goals.map((goal) => {
          const linkedProjects = projects.filter((project) => project.goalId === goal.id && project.status !== "archived");
          const linkedProjectIds = new Set(linkedProjects.map((project) => project.id));
          const linkedTasks = tasks.filter((task) => task.goalId === goal.id || (task.projectId ? linkedProjectIds.has(task.projectId) : false));
          const linkedHabits = habits.filter((habit) => habit.goalId === goal.id && habit.status !== "archived");
          const next = linkedTasks.filter((task) => task.status === "active").sort((a, b) => a.order - b.order)[0];
          return (
            <div className="settings-card entity-card" key={goal.id}>
              <div className="section-head">
                <strong>{goal.title}</strong>
                <button className="secondary-button" aria-label={`Редактировать цель ${goal.title}`} onClick={() => editGoal(goal)}>Изменить</button>
                <select aria-label={`Статус цели ${goal.title}`} value={goal.status} onChange={(event) => { const status = event.target.value as typeof goal.status; void planningRepository.updateGoal(goal, { status, progressState: status === "achieved" ? "achieved" : goal.progressState === "achieved" ? "in_progress" : goal.progressState }); }}>
                  <option value="active">В работе</option><option value="paused">Пауза</option><option value="achieved">Достигнута</option><option value="abandoned">Отказался</option><option value="archived">Архив</option>
                </select>
              </div>
              {editing?.kind === "goal" && editing.id === goal.id && (
                <form className="entity-edit-form" onSubmit={(event) => { event.preventDefault(); void saveEntity(); }}>
                  <label>Название<input aria-label={`Название цели ${goal.title}`} value={editDraft.title} onChange={(event) => setEditDraft({ ...editDraft, title: event.target.value })} required /></label>
                  <label>Желаемый результат<textarea aria-label="Желаемый результат" value={editDraft.desiredOutcome} onChange={(event) => setEditDraft({ ...editDraft, desiredOutcome: event.target.value })} /></label>
                  <label>Зачем эта цель<textarea aria-label="Зачем эта цель" value={editDraft.why} onChange={(event) => setEditDraft({ ...editDraft, why: event.target.value })} /></label>
                  <div className="field-grid">
                    <label>Сфера<select aria-label="Сфера цели при редактировании" value={editDraft.areaId} onChange={(event) => setEditDraft({ ...editDraft, areaId: event.target.value })}><option value="">Без сферы</option>{missingEditArea && <option value={missingEditArea}>Связанная сфера не найдена</option>}{areaChoices(editDraft.areaId).map((area) => <option key={area.id} value={area.id}>{areaLabel(area)}</option>)}</select></label>
                    <label>Срок<input aria-label="Срок цели" type="date" value={editDraft.date} onChange={(event) => setEditDraft({ ...editDraft, date: event.target.value })} /></label>
                  </div>
                  <button className="primary-button" type="submit">Сохранить</button>
                  <button className="text-button" type="button" onClick={() => setEditing(null)}>Отмена</button>
                </form>
              )}
              <div className="field-grid goal-progress-control">
                <label>Прогресс<select aria-label={`Прогресс цели ${goal.title}`} value={goal.progressState} disabled={goal.status === "achieved"} onChange={(event) => void planningRepository.updateGoal(goal, { progressState: event.target.value as typeof goal.progressState })}><option value="not_started">Не начата</option><option value="in_progress">В процессе</option><option value="near_done">Почти готово</option><option value="achieved">Достигнута</option></select></label>
              </div>
              <p>{linkedProjects.length} проектов · {linkedHabits.length} привычек · {linkedTasks.filter((task) => task.status === "completed").length}/{linkedTasks.length} дел выполнено</p>
              {next && <p>Следующее действие: {next.title}</p>}
              {goal.status === "active" && <button className="secondary-button" onClick={() => { setSearchParams({ tab: "projects" }, { replace: true }); setTitle(`${goal.title} — проект`); setGoalLink(goal.id); }}>+ Проект для цели</button>}
              <button className="icon-button" aria-label={`Архивировать цель ${goal.title}`} onClick={() => void planningRepository.updateGoal(goal, { status: "archived" })}>В архив</button>
            </div>
          );
        })}

        {tab === "projects" && projects.map((project) => {
          const linked = tasks.filter((task) => task.projectId === project.id);
          const next = linked.filter((task) => task.status === "active").sort((a, b) => a.order - b.order)[0];
          return (
            <div className="settings-card entity-card" key={project.id}>
              <div className="section-head">
                <strong>{project.title}</strong>
                <button className="secondary-button" aria-label={`Редактировать проект ${project.title}`} onClick={() => editProject(project)}>Изменить</button>
                <select aria-label={`Статус проекта ${project.title}`} value={project.status} onChange={(event) => void requestProjectStatus(project, event.target.value as typeof project.status)}>
                  <option value="active">В работе</option><option value="paused">Пауза</option><option value="completed">Завершён</option><option value="archived">Архив</option>
                </select>
              </div>
              {editing?.kind === "project" && editing.id === project.id && (
                <form className="entity-edit-form" onSubmit={(event) => { event.preventDefault(); void saveEntity(); }}>
                  <label>Название<input aria-label={`Название проекта ${project.title}`} value={editDraft.title} onChange={(event) => setEditDraft({ ...editDraft, title: event.target.value })} required /></label>
                  <label>Описание<textarea aria-label="Описание проекта" value={editDraft.description} onChange={(event) => setEditDraft({ ...editDraft, description: event.target.value })} /></label>
                  <div className="field-grid">
                    <label>Цель<select aria-label="Цель проекта при редактировании" value={editDraft.goalId} onChange={(event) => setEditDraft({ ...editDraft, goalId: event.target.value })}><option value="">Без цели</option>{missingEditGoal && <option value={missingEditGoal}>Связанная цель не найдена</option>}{goalChoices(editDraft.goalId).map((goal) => <option key={goal.id} value={goal.id}>{goalLabel(goal)}</option>)}</select></label>
                    <label>Сфера<select aria-label="Сфера проекта при редактировании" value={editDraft.areaId} onChange={(event) => setEditDraft({ ...editDraft, areaId: event.target.value })}><option value="">Без сферы</option>{missingEditArea && <option value={missingEditArea}>Связанная сфера не найдена</option>}{areaChoices(editDraft.areaId).map((area) => <option key={area.id} value={area.id}>{areaLabel(area)}</option>)}</select></label>
                    <label>Срок<input aria-label="Срок проекта" type="date" value={editDraft.date} onChange={(event) => setEditDraft({ ...editDraft, date: event.target.value })} /></label>
                  </div>
                  <button className="primary-button" type="submit">Сохранить</button>
                  <button className="text-button" type="button" onClick={() => setEditing(null)}>Отмена</button>
                </form>
              )}
              <p>{linked.filter((task) => task.status === "completed").length}/{linked.length} дел выполнено · цель: {goals.find((goal) => goal.id === project.goalId)?.title ?? "не выбрана"}</p>
              {next && <p>Следующее действие: {next.title}</p>}
              <button className="icon-button" aria-label={`Архивировать проект ${project.title}`} onClick={() => void planningRepository.updateProject(project, { status: "archived" })}>В архив</button>
            </div>
          );
        })}

        {tab === "areas" && areas.map((area) => {
          const areaGoals = goals.filter((goal) => goal.areaId === area.id);
          const areaProjects = projects.filter((project) => project.areaId === area.id);
          const areaTasks = tasks.filter((task) => task.areaId === area.id);
          const areaHabits = habits.filter((habit) => habit.areaId === area.id && habit.status !== "archived");
          return (
            <div className="settings-card entity-card" key={area.id}>
              <div className="trash-row">
                <strong>{area.icon} {area.title}</strong>
                <span>{areaGoals.length} целей · {areaProjects.length} проектов · {areaTasks.length} дел · {areaHabits.length} привычек</span>
                <button className="secondary-button" aria-label={`Редактировать сферу ${area.title}`} onClick={() => editArea(area)}>Изменить</button>
                <button className="icon-button" aria-label={`${area.archived ? "Вернуть" : "В архив"} сферу ${area.title}`} onClick={() => void planningRepository.updateArea(area, { archived: !area.archived })}>{area.archived ? "Вернуть" : "В архив"}</button>
              </div>
              {editing?.kind === "area" && editing.id === area.id && (
                <form className="entity-edit-form" onSubmit={(event) => { event.preventDefault(); void saveEntity(); }}>
                  <label>Название сферы<input aria-label={`Название сферы ${area.title}`} value={editDraft.title} onChange={(event) => setEditDraft({ ...editDraft, title: event.target.value })} required /></label>
                  <div className="field-grid">
                    <label>Значок<input aria-label="Значок сферы при редактировании" maxLength={8} value={editDraft.icon} onChange={(event) => setEditDraft({ ...editDraft, icon: event.target.value })} /></label>
                    <label>Порядок<input aria-label="Порядок сферы при редактировании" type="number" min="1" value={editDraft.order} onChange={(event) => setEditDraft({ ...editDraft, order: Math.max(1, Number(event.target.value)) })} /></label>
                  </div>
                  <button className="primary-button" type="submit">Сохранить</button>
                  <button className="text-button" type="button" onClick={() => setEditing(null)}>Отмена</button>
                </form>
              )}
            </div>
          );
        })}
      </section>
    )}

    {projectCompletion && (() => {
      const project = projects.find((item) => item.id === projectCompletion.projectId);
      const pending = projectCompletion.taskIds.map((id) => tasks.find((task) => task.id === id)).filter((task): task is Task => Boolean(task && task.status === "active" && !task.deletedAt));
      const targets = projects.filter((item) => item.id !== projectCompletion.projectId && item.status === "active" && !item.deletedAt);
      return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setProjectCompletion(null); }}>
        <section className="global-search project-completion-dialog" role="dialog" aria-modal="true" aria-labelledby="project-completion-title">
          <h2 id="project-completion-title">В проекте остались активные дела</h2>
          <p><strong>{project?.title ?? "Проект"}</strong>: {pending.length} {pending.length === 1 ? "дело" : "дел"}. Перед завершением проекта выбери, что с ними сделать.</p>
          <div className="project-completion-list">{pending.slice(0, 6).map((task) => <div className="trash-row" key={task.id}><span>{task.title}</span></div>)}{pending.length > 6 && <p className="quiet-empty">И ещё {pending.length - 6}</p>}</div>
          <div className="project-completion-actions">
            <button className="secondary-button" onClick={() => void completeProject(projectCompletion.projectId, "complete")}>Завершить проект и эти дела</button>
            <button className="secondary-button" onClick={() => void completeProject(projectCompletion.projectId, "unlink")}>Завершить, дела оставить без проекта</button>
            {targets.length > 0 && <div className="field-grid">
              <label>Перенести дела в проект<select aria-label="Проект для переноса активных дел" value={projectCompletion.targetProjectId} onChange={(event) => setProjectCompletion((current) => current ? { ...current, targetProjectId: event.target.value } : current)}>{targets.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
              <button className="secondary-button" disabled={!projectCompletion.targetProjectId} onClick={() => void completeProject(projectCompletion.projectId, "move")}>Перенести и завершить проект</button>
            </div>}
            <button className="text-button" onClick={() => setProjectCompletion(null)}>Отмена</button>
          </div>
        </section>
      </div>;
    })()}
  </>;
}
