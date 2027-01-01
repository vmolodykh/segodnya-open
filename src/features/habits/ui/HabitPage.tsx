import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Play, Plus, SkipForward } from "lucide-react";
import { habitRepository, defaultHabitDraft, type HabitDraft } from "../data/habitRepository";
import { habitCurrentStreak, habitEntrySucceeded, habitEntryIsPartial, habitParametersForDate, habitWeeklyTargetMet, isHabitScheduledOn, type Habit, type HabitEntry } from "../domain/habit";
import type { LocalDateKey } from "../../../core/domain/entity";
import { database } from "../../../core/database/database";
import { reminderRepository } from "../../reminders/data/reminderRepository";
import { notificationService } from "../../../core/platform/notificationService";
import { planningRepository } from "../../planning/data/planningRepository";
import { weekStart } from "../../planning/domain/planning";
import { localDate } from "../../tasks/domain/task";
import { HabitEditForm } from "./HabitEditForm";
import { useNavigate } from "react-router-dom";

export function HabitPage() {
  const navigate = useNavigate();
  const loaded = useLiveQuery(async () => {
    const [allHabits, allGoals, allAreas, allEntries] = await Promise.all([habitRepository.all(), planningRepository.goals(), planningRepository.areas(), database.habitEntries.toArray()]);
    return {
      habits: allHabits.filter((habit) => !habit.deletedAt),
      goals: allGoals.filter((goal) => !goal.deletedAt),
      areas: allAreas.filter((area) => !area.deletedAt),
      entries: allEntries.filter((entry) => !entry.deletedAt),
    };
  }, [], { habits: [] as Habit[], goals: [] as Awaited<ReturnType<typeof planningRepository.goals>>, areas: [] as Awaited<ReturnType<typeof planningRepository.areas>>, entries: [] as HabitEntry[] });
  const { habits, goals, areas, entries } = loaded;
  const activeGoals = goals.filter((goal) => goal.status === "active");
  const activeAreas = areas.filter((area) => !area.archived);
  const [title, setTitle] = useState("");
  const [type, setType] = useState<HabitDraft["type"]>("boolean");
  const [schedule, setSchedule] = useState<HabitDraft["schedule"]>({ mode: "daily" });
  const [target, setTarget] = useState(1);
  const [reminderTime, setReminderTime] = useState("");
  const [history, setHistory] = useState(false);
  const [editingHabitId, setEditingHabitId] = useState<string | null>(null);
  const [entryDate, setEntryDate] = useState(localDate());
  const observedToday = useRef(localDate());
  useEffect(() => {
    const refreshDate = () => {
      const today = localDate();
      const previousToday = observedToday.current;
      observedToday.current = today;
      if (today !== previousToday) setEntryDate((selected) => selected === previousToday ? today : selected);
    };
    const timer = window.setInterval(refreshDate, 30_000);
    window.addEventListener("focus", refreshDate);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refreshDate); };
  }, []);
  const [weekdaySet, setWeekdaySet] = useState<number[]>([]); const [interval, setInterval] = useState(2); const [intervalUnit, setIntervalUnit] = useState<"day" | "week" | "month">("day");
  const [goalId, setGoalId] = useState(""); const [areaId, setAreaId] = useState("");
  const day = entryDate;
  const entriesByHabit = useMemo(() => {
    const grouped = new Map<string, HabitEntry[]>();
    for (const entry of entries) {
      const group = grouped.get(entry.habitId) ?? [];
      group.push(entry);
      grouped.set(entry.habitId, group);
    }
    return grouped;
  }, [entries]);
  const currentEntries = useMemo(() => new Map(entries.filter((entry) => entry.localDate === day).map((entry) => [entry.habitId, entry])), [entries, day]);
  const due = useMemo(() => habits.filter((habit) => {
    if (!isHabitScheduledOn(habit, day as LocalDateKey)) return false;
    const parameters = habitParametersForDate(habit, day as LocalDateKey);
    return !(parameters.schedule.mode === "xPerWeek" && habitWeeklyTargetMet(habit, entriesByHabit.get(habit.id) ?? [], weekStart(day as LocalDateKey)));
  }), [habits, day, entriesByHabit]);
  const add = async () => {
    if (!title.trim()) return;
    const habit = await habitRepository.create({ ...defaultHabitDraft(title.trim(), type), targetValue: type === "boolean" ? 1 : Math.max(1, target), unit: type === "duration" ? "мин" : type === "count" ? "раз" : "", schedule, goalId: goalId || null, areaId: areaId || null });
    if (reminderTime) { const days = schedule.mode === "selectedWeekdays" ? schedule.weekdays ?? [] : schedule.mode === "weekdays" ? [0, 1, 2, 3, 4] : []; const reminder = await reminderRepository.setHabitReminder(habit.id, reminderTime, days, null, habit.title); await habitRepository.update(habit.id, { reminderId: reminder.id }); }
    setTitle("");
  };
  const entriesFor = (habit: Habit) => entriesByHabit.get(habit.id) ?? [];
  const current = (habit: Habit) => currentEntries.get(habit.id);
  const record = async (habit: Habit, value: number, status: HabitEntry["status"]) => { await habitRepository.mark(habit, day, value, status); };
  const setHabitStatus = async (habit: Habit, status: Habit["status"]) => {
    const updated = await habitRepository.update(habit.id, { status });
    if (!updated.reminderId) return;
    const reminder = await reminderRepository.get(updated.reminderId);
    if (!reminder || reminder.deletedAt || !reminder.enabled) return;
    if (status === "active") await notificationService.scheduleReminder(reminder, updated.title);
    else await notificationService.cancelReminder(reminder.id);
  };
  const streak = (habit: Habit) => habitCurrentStreak(habit, entriesFor(habit), day as LocalDateKey);
  return <>
    <div className="page-heading"><div><p className="eyebrow">Практика без оценок</p><h1>Привычки</h1></div></div>
    <div className="capture-box habit-capture-box"><input aria-label="Новая привычка" placeholder="Например, читать" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
      <select aria-label="Тип привычки" value={type} onChange={(e) => setType(e.target.value as HabitDraft["type"])}><option value="boolean">Отметка</option><option value="count">Количество</option><option value="duration">Длительность</option></select>
      {type !== "boolean" && <input aria-label="Цель" type="number" min="1" value={target} onChange={(e) => setTarget(Number(e.target.value))} />}
      <select aria-label="Расписание" value={schedule.mode} onChange={(e) => { const mode = e.target.value as HabitDraft["schedule"]["mode"]; if (mode === "xPerWeek") setSchedule({ mode, weeklyTarget: 3 }); else if (mode === "custom") setSchedule({ mode, interval, intervalUnit, anchorDate: day as LocalDateKey }); else if (mode === "selectedWeekdays") setSchedule({ mode, weekdays: weekdaySet }); else setSchedule({ mode }); }}><option value="daily">Каждый день</option><option value="weekdays">По будням</option><option value="selectedWeekdays">Выбрать дни</option><option value="xPerWeek">Раз в неделю (X раз)</option><option value="custom">С интервалом</option></select>
      {schedule.mode === "selectedWeekdays" && <div className="weekday-choices">{["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map((name,index) => <label key={name}><input type="checkbox" checked={weekdaySet.includes(index)} onChange={(e) => { const next = e.target.checked ? [...weekdaySet,index] : weekdaySet.filter((n) => n !== index); setWeekdaySet(next); setSchedule({ mode: "selectedWeekdays", weekdays: next }); }} />{name}</label>)}</div>}
      {schedule.mode === "xPerWeek" && <label className="field-label">Раз в неделю<input aria-label="Сколько раз в неделю" type="number" min="1" max="7" value={schedule.weeklyTarget ?? 3} onChange={(e) => setSchedule({ mode: "xPerWeek", weeklyTarget: Number(e.target.value) })} /></label>}
      {schedule.mode === "custom" && <><label className="field-label">Каждые<input aria-label="Интервал расписания" type="number" min="1" value={interval} onChange={(e) => { const value = Number(e.target.value); setInterval(value); setSchedule({ mode: "custom", interval: value, intervalUnit, anchorDate: day as LocalDateKey }); }} /></label><select aria-label="Единица интервала" value={intervalUnit} onChange={(e) => { const unit = e.target.value as typeof intervalUnit; setIntervalUnit(unit); setSchedule({ mode: "custom", interval, intervalUnit: unit, anchorDate: day as LocalDateKey }); }}><option value="day">Дней</option><option value="week">Недель</option><option value="month">Месяцев</option></select></>}
      <select aria-label="Связать с целью" value={goalId} onChange={(e) => setGoalId(e.target.value)}><option value="">Без цели</option>{activeGoals.map((goal) => <option value={goal.id} key={goal.id}>{goal.title}</option>)}</select>
      <select aria-label="Связать со сферой" value={areaId} onChange={(e) => setAreaId(e.target.value)}><option value="">Без сферы</option>{activeAreas.map((area) => <option value={area.id} key={area.id}>{area.title}</option>)}</select>
      <input aria-label="Время напоминания" title="Время напоминания" type="time" value={reminderTime} onChange={(e) => setReminderTime(e.target.value)} />
      <button aria-label="Добавить привычку" onClick={() => void add()}><Plus /></button></div>
    <section className="section"><div className="section-head"><h2>{entryDate === localDate() ? "Сегодня" : "Отметка за дату"}</h2><label className="field-label">Дата отметки<input aria-label="Дата отметки привычек" type="date" value={entryDate} max={localDate()} onChange={(event) => setEntryDate(event.target.value || localDate())} /></label><span>{due.filter((h) => habitEntrySucceeded(h, current(h))).length} / {due.length}</span></div>
      {!due.length && <div className="quiet-empty">На сегодня привычек нет</div>}
      {due.map((h) => {
        const entry = current(h);
        const done = habitEntrySucceeded(h, entry);
        const parameters = habitParametersForDate(h, day as LocalDateKey);
        const value = entry?.deletedAt ? 0 : entry?.value ?? 0;
        return <article className="task-row" key={h.id}>
          <button className={`task-check ${done ? "checked" : ""}`} aria-label={done ? `Отменить ${h.title}` : `Отметить ${h.title}`} onClick={() => void (done ? habitRepository.clearEntry(h.id, day) : record(h, parameters.targetValue, "completed"))}>{done ? <Check size={16} /> : <span>○</span>}</button>
          <div className="task-title-button"><span className="task-title">{h.title}</span><span className="task-meta">{parameters.targetValue} {parameters.unit || ""} · серия {streak(h)} {parameters.schedule.mode === "xPerWeek" ? "нед." : "дн."} {habitEntryIsPartial(h, entry) ? "· частично" : entry?.status === "skipped" ? "· пропущено" : ""}</span></div>
          {parameters.type !== "boolean" && <div className="task-actions"><button className="secondary-button" aria-label={`Уменьшить ${h.title}`} onClick={() => { const next = Math.max(0, value - 1); void (next === 0 ? habitRepository.clearEntry(h.id, day) : record(h, next, next >= parameters.targetValue ? "completed" : "partial")); }}>−</button><button className="secondary-button" aria-label={`Увеличить ${h.title}`} onClick={() => { const next = value + 1; void record(h, next, next >= parameters.targetValue ? "completed" : "partial"); }}>+ {value}/{parameters.targetValue}</button></div>}
          {parameters.type === "duration" && <button className="icon-button" aria-label={`Начать фокус для ${h.title}`} title="Начать фокус" onClick={() => navigate(`/focus?habit=${encodeURIComponent(h.id)}`)}><Play size={16} /></button>}
          <button className="icon-button" aria-label={`Пропустить ${h.title}`} title="Пропустить" onClick={() => void record(h, 0, "skipped")}><SkipForward size={16} /></button>
          <button className="icon-button" aria-label={`Пауза: ${h.title}`} title={h.status === "paused" ? "Продолжить" : "Приостановить"} onClick={() => void setHabitStatus(h, h.status === "paused" ? "active" : "paused")}>{h.status === "paused" ? "▶" : "Ⅱ"}</button>
          <button className="icon-button" aria-label={`Удалить ${h.title}`} title="В архив" onClick={() => void setHabitStatus(h, "archived")}>⌁</button>
        </article>;
      })}
    </section>
    <section className="section"><button className="completed-toggle" aria-expanded={history} onClick={() => setHistory(!history)}>История и статистика {history ? "⌃" : "⌄"}</button>{history && habits.map((h) => {
      const records = entriesFor(h).slice().sort((a, b) => b.localDate.localeCompare(a.localDate));
      const completed = records.filter((entry) => habitEntrySucceeded(h, entry)).length;
      const partial = records.filter((entry) => habitEntryIsPartial(h, entry)).length;
      const skipped = records.filter((entry) => entry.status === "skipped").length;
      const total = h.type === "boolean" ? null : records.reduce((sum, entry) => sum + entry.value, 0);
      return <article className="settings-card" key={h.id}>
        <h3>{h.title}</h3>
        <p>{h.status === "paused" ? "На паузе · " : h.status === "archived" ? "В архиве · " : ""}Серия: {streak(h)} {h.schedule.mode === "xPerWeek" ? "нед." : "дн."} · выполнено {completed} · частично {partial} · пропущено {skipped}{total === null ? "" : ` · всего ${total} ${h.unit}`}</p>
        {records.length ? <ul className="habit-history-list" aria-label={`История привычки «${h.title}»`}>
          {records.filter((entry) => !entry.deletedAt).slice(0, 14).map((entry) => { const parameters = habitParametersForDate(h, entry.localDate); return <li key={entry.id}><time dateTime={entry.localDate}>{entry.localDate}</time><span>{entry.status === "skipped" ? "Пропущено" : habitEntrySucceeded(h, entry) ? "Выполнено" : "Частично"}</span>{parameters.type !== "boolean" && <span>{entry.value} {parameters.unit}</span>}</li>; })}
        </ul> : <div className="quiet-empty">Пока нет отметок</div>}
        {editingHabitId === h.id ? <HabitEditForm habit={h} goals={goals} areas={areas} onSave={() => setEditingHabitId(null)} onCancel={() => setEditingHabitId(null)} /> : <div className="focus-actions">
          {h.status !== "archived" && <button className="secondary-button" onClick={() => setEditingHabitId(h.id)}>Изменить</button>}
          {h.status !== "archived" && <button className="secondary-button" onClick={() => void setHabitStatus(h, h.status === "paused" ? "active" : "paused")}>{h.status === "paused" ? "Возобновить" : "Поставить на паузу"}</button>}
          <button className="secondary-button" onClick={() => void setHabitStatus(h, h.status === "archived" ? "active" : "archived")}>{h.status === "archived" ? "Вернуть из архива" : "В архив"}</button>
        </div>}
      </article>;
    })}</section>
  </>;
}
