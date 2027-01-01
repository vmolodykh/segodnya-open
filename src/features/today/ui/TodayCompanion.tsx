import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Clock3, Sunrise, Sunset } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { habitRepository } from "../../habits/data/habitRepository";
import { addLocalDays, habitEntrySucceeded, habitParametersForDate, habitWeeklyTargetMet, isHabitScheduledOn, type Habit, type HabitEntry } from "../../habits/domain/habit";
import { planningRepository } from "../../planning/data/planningRepository";
import { weekStart } from "../../planning/domain/planning";
import { taskRepository } from "../../tasks/data/taskRepository";
import { focusElapsedSeconds } from "../../focus/domain/focusSession";
import { localDate, type Task } from "../../tasks/domain/task";
import type { LocalDateKey } from "../../../core/domain/entity";
import { database } from "../../../core/database/database";

function tomorrowOf(key: string) { const [y,m,d] = key.split("-").map(Number); const date = new Date(y,m-1,d+1,12); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`; }
export function TodayCompanion({ tasks, taskDoneCount, taskTotalCount, openMorningRequest = 0, openEveningRequest = 0 }: { tasks: Task[]; taskDoneCount: number; taskTotalCount: number; openMorningRequest?: number; openEveningRequest?: number }) {
  const day = localDate(); const navigate = useNavigate();
  const todayData = useLiveQuery(async () => {
    const weekFrom = weekStart(day as LocalDateKey);
    const weekThrough = addLocalDays(weekFrom, 6);
    const dayFrom = new Date(`${day}T00:00:00`);
    const dayThrough = new Date(dayFrom);
    dayThrough.setDate(dayThrough.getDate() + 1);
    const [allHabits, daily, allEntries, sessions] = await Promise.all([
      habitRepository.all(),
      planningRepository.dailyFor(day),
      database.habitEntries.where("localDate").between(weekFrom, weekThrough, true, true).toArray(),
      database.focusSessions.where("startedAt").between(dayFrom.toISOString(), dayThrough.toISOString(), true, false).toArray(),
    ]);
    const entries = allEntries.filter((entry) => !entry.deletedAt);
    const entriesByHabit = new Map<string, HabitEntry[]>();
    for (const entry of entries) {
      const group = entriesByHabit.get(entry.habitId) ?? [];
      group.push(entry);
      entriesByHabit.set(entry.habitId, group);
    }
    const habits = allHabits.filter((habit) => {
      if (habit.deletedAt || habit.status !== "active" || !isHabitScheduledOn(habit, day as LocalDateKey)) return false;
      const parameters = habitParametersForDate(habit, day as LocalDateKey);
      return !(parameters.schedule.mode === "xPerWeek" && habitWeeklyTargetMet(habit, entriesByHabit.get(habit.id) ?? [], weekFrom));
    });
    const focusMinutes = Math.floor(sessions.filter((session) => !session.deletedAt && session.phase === "focus").reduce((sum, session) => sum + (session.focusedSeconds || focusElapsedSeconds(session)), 0) / 60);
    return { habits, entries, focusMinutes, started: Boolean(daily?.startedAt), closed: Boolean(daily?.closedAt) };
  }, [day], { habits: [] as Habit[], entries: [] as HabitEntry[], focusMinutes: 0, started: false, closed: false });
  const { habits, entries, focusMinutes, started, closed } = todayData;
  const [morning, setMorning] = useState(false); const [evening, setEvening] = useState(false); const [unloadOpen, setUnloadOpen] = useState(false); const [undoTask, setUndoTask] = useState<Task | null>(null);
  useEffect(() => { if (openMorningRequest > 0 && !started && !closed) setMorning(true); }, [closed, openMorningRequest, started]);
  useEffect(() => { if (openEveningRequest > 0 && !closed) setEvening(true); }, [closed, openEveningRequest]);
  const entriesByHabitDate = useMemo(() => new Map(entries.filter((entry) => entry.localDate === day).map((entry) => [entry.habitId, entry])), [entries, day]);
  const todaysHabits = habits;
  const habitDone = todaysHabits.filter((habit) => habitEntrySucceeded(habit, entriesByHabitDate.get(habit.id))).length;
  const todayTasks = tasks.filter((task) => !task.deletedAt && task.status === "active" && task.scheduledDate === day);
  const carry = tasks.filter((task) => !task.deletedAt && task.status === "active" && task.scheduledDate !== null && task.scheduledDate < day);
  const completed = tasks.filter((task) => !task.deletedAt && task.status === "completed" && task.completedAt && localDate(new Date(task.completedAt)) === day);
  const workload = useMemo(() => todayTasks.reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0), [todayTasks]);
  const markHabit = async (habit: Habit) => {
    const entry = entriesByHabitDate.get(habit.id);
    const done = habitEntrySucceeded(habit, entry);
    if (done) { await habitRepository.clearEntry(habit.id, day); return; }
    const parameters = habitParametersForDate(habit, day as LocalDateKey);
    await habitRepository.mark(habit, day, parameters.targetValue, "completed");
  };
  const reschedule = async (task: Task, date: string | null) => { await taskRepository.update(task.id, { scheduledDate: date as Task["scheduledDate"] }); };
  return <>
    <section className="section"><div className="section-head"><h2>Привычки</h2><span>{habitDone} / {todaysHabits.length}</span></div>{todaysHabits.length ? todaysHabits.map((habit) => {
      const entry = entriesByHabitDate.get(habit.id);
      const done = habitEntrySucceeded(habit, entry);
      const parameters = habitParametersForDate(habit, day as LocalDateKey);
      const value = entry?.deletedAt ? 0 : entry?.value ?? 0;
      return <div className="trash-row" key={habit.id}><button className={`task-check ${done ? "checked" : ""}`} aria-label={done ? `Отменить ${habit.title}` : `Отметить ${habit.title}`} onClick={() => void markHabit(habit)}>{done && <Check size={15} />}</button><span>{habit.title}{parameters.type !== "boolean" ? ` · ${value}/${parameters.targetValue} ${parameters.unit}` : ""}</span>{parameters.type !== "boolean" && <button className="icon-button" aria-label={`Добавить к ${habit.title}`} onClick={async () => { const next = value + 1; await habitRepository.mark(habit, day, next, next >= parameters.targetValue ? "completed" : "partial"); }}>+</button>}{parameters.type === "duration" && <button className="icon-button" aria-label={`Начать фокус для ${habit.title}`} title="Начать фокус" onClick={() => navigate(`/focus?habit=${encodeURIComponent(habit.id)}`)}><Clock3 size={15} /></button>}</div>;
    }) : <div className="quiet-empty">Привычек на сегодня пока нет. <button className="text-button" onClick={() => navigate("/habits")}>Добавить привычку</button></div>}</section>
    <section className="section today-progress-section" aria-label="Прогресс дня"><div className="section-head"><h2>Прогресс</h2><span>по факту</span></div><div className="today-progress-grid"><div><span>Дела</span><strong>{taskDoneCount} / {taskTotalCount}</strong></div><div><span>Привычки</span><strong>{habitDone} / {todaysHabits.length}</strong></div><div><span>Фокус</span><strong>{focusMinutes} мин</strong></div></div></section>
    {workload > 480 && <section className="settings-card"><p className="eyebrow">Нагрузка</p><h2>В плане больше 8 часов</h2><p>Можно перенести часть дел на другой день — план останется гибким.</p><button className="secondary-button" aria-expanded={unloadOpen} onClick={() => setUnloadOpen(!unloadOpen)}>Разгрузить день</button>{unloadOpen && <div className="settings-card" aria-label="Разгрузка дня"><h3>Что перенести?</h3>{todayTasks.map((task) => <div className="trash-row" key={task.id}><span>{task.title} · {task.estimatedMinutes ?? "без оценки"} мин</span><button className="secondary-button" onClick={() => void reschedule(task, tomorrowOf(day))}>На завтра</button><button className="secondary-button" onClick={() => void reschedule(task, null)}>Во входящие</button><label className="date-action">Выбрать дату<input aria-label={`Дата переноса ${task.title}`} type="date" min={tomorrowOf(day)} value={task.scheduledDate ?? tomorrowOf(day)} onChange={(event) => { if (event.target.value) void reschedule(task, event.target.value); }} /></label></div>)}</div>}</section>}
    {!started && !closed && <section className="section" id="morning-planning"><button className="secondary-button" onClick={() => setMorning(!morning)}><Sunrise size={17} /> Спланировать день</button>{morning && <div className="settings-card"><h2>Начало дня</h2><p>Разбери хвосты и проверь, сколько времени займёт план. Главное можно выбрать звёздочкой у дела.</p>{carry.length ? carry.map((task) => <div className="trash-row" key={task.id}><span>{task.title}</span><button className="secondary-button" onClick={() => void reschedule(task, day)}>Сегодня</button><button className="icon-button" onClick={() => void reschedule(task, null)}>Во входящие</button></div>) : <p>Незавершённых дел с прошлых дат нет.</p>}<p><Clock3 size={15} /> Оценка нагрузки: {workload ? `${Math.floor(workload/60)} ч ${workload%60} мин` : "не задана"}</p><button className="primary-button" onClick={async () => { await planningRepository.startDay(day); setMorning(false); }}>Начать день</button><button className="text-button" onClick={() => setMorning(false)}>Пропустить</button></div>}</section>}
    {!closed && <section className="section"><button className="text-button" onClick={() => setEvening(!evening)}><Sunset size={17} /> Завершить день</button>{evening && <div className="settings-card"><h2>Итоги дня</h2><p>{completed.length} дел выполнено · {habitDone} из {todaysHabits.length} привычек отмечено · {focusMinutes} мин в фокусе</p>{todayTasks.map((task) => <div className="trash-row" key={task.id}><span>{task.title}</span><button className="secondary-button" onClick={() => void reschedule(task, tomorrowOf(day))}>Завтра</button><button className="secondary-button" onClick={() => void reschedule(task, null)}>Во входящие</button><label className="date-action">Выбрать дату<input aria-label={`Выбрать дату для ${task.title}`} type="date" value={task.scheduledDate ?? day} onChange={(e) => void reschedule(task, e.target.value)} /></label><button className="icon-button" aria-label={`Удалить ${task.title}`} onClick={async () => { await taskRepository.softDelete(task.id); setUndoTask(task); }}>Удалить</button></div>)}{undoTask && <p role="status">Дело перемещено в корзину. <button className="text-button" onClick={async () => { await taskRepository.restore(undoTask.id); setUndoTask(null); }}>Отменить</button></p>}{!todayTasks.length && <p>Все запланированные дела разобраны.</p>}<button className="primary-button" onClick={async () => { await planningRepository.closeDay(day); setEvening(false); }}>Сохранить завершение дня</button><button className="text-button" onClick={() => navigate("/overview")}>Открыть обзор</button></div>}</section>}
    {closed && <div className="quiet-empty">День завершён. Итоги можно открыть в разделе «Обзор».</div>}
  </>;
}
