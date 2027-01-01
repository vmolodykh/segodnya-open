import { useEffect, useState, type FormEvent } from "react";
import { habitRepository } from "../data/habitRepository";
import type { Habit, HabitSchedule, HabitType } from "../domain/habit";
import type { Area, Goal } from "../../planning/domain/planning";
import { reminderRepository } from "../../reminders/data/reminderRepository";
import { localDate } from "../../tasks/domain/task";

type Draft = {
  title: string;
  type: HabitType;
  targetValue: number;
  unit: string;
  schedule: HabitSchedule;
  goalId: string;
  areaId: string;
};

const weekdayOptions = [["Пн", 0], ["Вт", 1], ["Ср", 2], ["Чт", 3], ["Пт", 4], ["Сб", 5], ["Вс", 6]] as const;

export function HabitEditForm({ habit, goals, areas, onSave, onCancel }: {
  habit: Habit;
  goals: Goal[];
  areas: Area[];
  onSave: () => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({
    title: habit.title,
    type: habit.type,
    targetValue: habit.targetValue,
    unit: habit.unit,
    schedule: { ...habit.schedule, weekdays: habit.schedule.weekdays ? [...habit.schedule.weekdays] : undefined },
    goalId: habit.goalId ?? "",
    areaId: habit.areaId ?? "",
  }));
  const [reminderTime, setReminderTime] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (habit.reminderId) void reminderRepository.get(habit.reminderId).then((reminder) => {
      if (active && reminder?.schedule.kind === "localTime") setReminderTime(reminder.schedule.time);
    });
    return () => { active = false; };
  }, [habit.id, habit.reminderId]);

  const setSchedule = (schedule: HabitSchedule) => setDraft((current) => ({ ...current, schedule }));
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const goalChoices = goals.filter((goal) => goal.status === "active" || goal.id === draft.goalId);
  const areaChoices = areas.filter((area) => !area.archived || area.id === draft.areaId);
  const missingGoal = draft.goalId && !goals.some((goal) => goal.id === draft.goalId) ? draft.goalId : null;
  const missingArea = draft.areaId && !areas.some((area) => area.id === draft.areaId) ? draft.areaId : null;
  const goalLabel = (goal: Goal) => goal.status === "active" ? goal.title : `${goal.title} · ${goal.status === "paused" ? "на паузе" : goal.status === "archived" ? "в архиве" : goal.status === "achieved" ? "достигнута" : "завершена"}`;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const schedule = draft.schedule;
      await habitRepository.update(habit.id, {
        title: draft.title.trim(),
        type: draft.type,
        targetValue: draft.type === "boolean" ? 1 : Math.max(1, draft.targetValue),
        unit: draft.type === "boolean" ? "" : draft.unit.trim(),
        schedule,
        goalId: draft.goalId || null,
        areaId: draft.areaId || null,
      });
      if (reminderTime) {
        const days = schedule.mode === "selectedWeekdays" ? schedule.weekdays ?? [] : schedule.mode === "weekdays" ? [0, 1, 2, 3, 4] : [];
        const reminder = await reminderRepository.setHabitReminder(habit.id, reminderTime, days, habit.reminderId, draft.title.trim());
        await habitRepository.update(habit.id, { reminderId: reminder.id });
      } else if (habit.reminderId) {
        await reminderRepository.remove(habit.reminderId);
        await habitRepository.update(habit.id, { reminderId: null });
      }
      onSave();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить привычку.");
    } finally {
      setSaving(false);
    }
  };

  const selectMode = (mode: HabitSchedule["mode"]) => {
    if (mode === "selectedWeekdays") setSchedule({ mode, weekdays: draft.schedule.weekdays ?? [] });
    else if (mode === "xPerWeek") setSchedule({ mode, weeklyTarget: draft.schedule.weeklyTarget ?? 3 });
    else if (mode === "custom") setSchedule({ mode, interval: draft.schedule.interval ?? 2, intervalUnit: draft.schedule.intervalUnit ?? "day", anchorDate: draft.schedule.anchorDate ?? localDate() as HabitSchedule["anchorDate"] });
    else setSchedule({ mode });
  };

  return <form className="entity-edit-form" aria-label={`Изменение привычки ${habit.title}`} onSubmit={(event) => void submit(event)}>
    <label>Название<input aria-label={`Название привычки ${habit.title}`} value={draft.title} onChange={(event) => update("title", event.target.value)} required /></label>
    <div className="field-grid">
      <label>Тип привычки<select aria-label={`Тип привычки ${habit.title}`} value={draft.type} onChange={(event) => {
        const type = event.target.value as HabitType;
        setDraft((current) => ({ ...current, type, targetValue: type === "boolean" ? 1 : current.targetValue, unit: type === "boolean" ? "" : current.unit || (type === "duration" ? "мин" : "раз") }));
      }}><option value="boolean">Отметка</option><option value="count">Количество</option><option value="duration">Длительность</option></select></label>
      {draft.type !== "boolean" && <><label>Цель<input aria-label={`Цель привычки ${habit.title}`} type="number" min="1" value={draft.targetValue} onChange={(event) => update("targetValue", Number(event.target.value))} /></label><label>Единица<input aria-label={`Единица привычки ${habit.title}`} value={draft.unit} onChange={(event) => update("unit", event.target.value)} /></label></>}
      <label>Расписание<select aria-label={`Расписание привычки ${habit.title}`} value={draft.schedule.mode} onChange={(event) => selectMode(event.target.value as HabitSchedule["mode"])}><option value="daily">Каждый день</option><option value="weekdays">По будням</option><option value="selectedWeekdays">Выбрать дни</option><option value="xPerWeek">Раз в неделю (X раз)</option><option value="custom">С интервалом</option></select></label>
      {draft.schedule.mode === "xPerWeek" && <label>Раз в неделю<input aria-label={`Сколько раз в неделю ${habit.title}`} type="number" min="1" max="7" value={draft.schedule.weeklyTarget ?? 3} onChange={(event) => setSchedule({ ...draft.schedule, weeklyTarget: Math.max(1, Math.min(7, Number(event.target.value) || 1)) })} /></label>}
      {draft.schedule.mode === "custom" && <><label>Каждые<input aria-label={`Интервал привычки ${habit.title}`} type="number" min="1" value={draft.schedule.interval ?? 1} onChange={(event) => setSchedule({ ...draft.schedule, interval: Math.max(1, Number(event.target.value) || 1) })} /></label><label>Единица интервала<select aria-label={`Единица интервала привычки ${habit.title}`} value={draft.schedule.intervalUnit ?? "day"} onChange={(event) => setSchedule({ ...draft.schedule, intervalUnit: event.target.value as NonNullable<HabitSchedule["intervalUnit"]> })}><option value="day">Дней</option><option value="week">Недель</option><option value="month">Месяцев</option></select></label></>}
      <label>Связать с целью<select aria-label={`Цель привычки для связи ${habit.title}`} value={draft.goalId} onChange={(event) => update("goalId", event.target.value)}><option value="">Без цели</option>{missingGoal && <option value={missingGoal}>Связанная цель не найдена</option>}{goalChoices.map((goal) => <option value={goal.id} key={goal.id}>{goalLabel(goal)}</option>)}</select></label>
      <label>Связать со сферой<select aria-label={`Сфера привычки для связи ${habit.title}`} value={draft.areaId} onChange={(event) => update("areaId", event.target.value)}><option value="">Без сферы</option>{missingArea && <option value={missingArea}>Связанная сфера не найдена</option>}{areaChoices.map((area) => <option value={area.id} key={area.id}>{area.archived ? `${area.title} · в архиве` : area.title}</option>)}</select></label>
      <label>Время напоминания<input aria-label={`Время напоминания привычки ${habit.title}`} type="time" value={reminderTime} onChange={(event) => setReminderTime(event.target.value)} /></label>
    </div>
    {draft.schedule.mode === "selectedWeekdays" && <fieldset className="weekday-choices"><legend>Дни недели</legend>{weekdayOptions.map(([label, weekday]) => <label key={weekday}><input type="checkbox" checked={draft.schedule.weekdays?.includes(weekday) ?? false} onChange={(event) => {
      const current = draft.schedule.weekdays ?? [];
      setSchedule({ ...draft.schedule, weekdays: event.target.checked ? [...current, weekday] : current.filter((day) => day !== weekday) });
    }} />{label}</label>)}</fieldset>}
    {error && <p role="alert">{error}</p>}
    <div className="focus-actions"><button className="primary-button" type="submit" disabled={saving}>{saving ? "Сохраняем…" : "Сохранить изменения"}</button><button className="text-button" type="button" onClick={onCancel}>Отмена</button></div>
  </form>;
}
