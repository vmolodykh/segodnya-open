import type { LocalDateKey, SyncableEntity } from "../../../core/domain/entity";

export type HabitType = "boolean" | "count" | "duration";

export type HabitSchedule = {
  mode: "daily" | "weekdays" | "selectedWeekdays" | "xPerWeek" | "custom";
  weekdays?: number[];
  weeklyTarget?: number;
  interval?: number;
  intervalUnit?: "day" | "week" | "month";
  anchorDate?: LocalDateKey;
};

export type HabitSchedulePeriod = {
  from: LocalDateKey;
  through: LocalDateKey | null;
  status: "active" | "paused";
  schedule: HabitSchedule;
  habitType?: HabitType;
  targetValue?: number;
  unit?: string;
};

export type Habit = SyncableEntity & {
  reminderId?: string | null;
  title: string;
  description: string;
  type: HabitType;
  targetValue: number;
  unit: string;
  schedule: HabitSchedule;
  scheduleHistory: HabitSchedulePeriod[];
  goalId: string | null;
  areaId: string | null;
  status: "active" | "paused" | "archived";
  pausedUntil: LocalDateKey | null;
  timeOfDay: "morning" | "day" | "evening" | null;
  order: number;
};

export type HabitEntry = SyncableEntity & {
  habitId: string;
  localDate: LocalDateKey;
  value: number;
  status: "completed" | "partial" | "skipped";
  note: string;
};

function localDateFromTimestamp(timestamp: string): LocalDateKey {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` as LocalDateKey;
}

function inferredScheduleHistory(habit: Habit): HabitSchedulePeriod[] {
  const withSnapshot = (period: HabitSchedulePeriod): HabitSchedulePeriod => ({
    ...period,
    habitType: period.habitType ?? habit.type,
    targetValue: period.targetValue ?? habit.targetValue,
    unit: period.unit ?? habit.unit,
  });
  if (habit.scheduleHistory.length) return habit.scheduleHistory.map(withSnapshot);
  const created = localDateFromTimestamp(habit.createdAt);
  if (habit.status === "active") return [withSnapshot({ from: created, through: null, status: "active", schedule: habit.schedule })];
  const changed = localDateFromTimestamp(habit.updatedAt);
  if (changed <= created) return [withSnapshot({ from: created, through: null, status: "paused", schedule: habit.schedule })];
  return [
    withSnapshot({ from: created, through: addLocalDays(changed, -1), status: "active", schedule: habit.schedule }),
    withSnapshot({ from: changed, through: null, status: "paused", schedule: habit.schedule }),
  ];
}

export function transitionHabitSchedule(
  habit: Habit,
  status: Habit["status"],
  schedule: HabitSchedule,
  effectiveDate: LocalDateKey,
  parameters: Pick<Habit, "type" | "targetValue" | "unit"> = habit,
): HabitSchedulePeriod[] {
  const previousHistory = inferredScheduleHistory(habit);
  const before = addLocalDays(effectiveDate, -1);
  const closedPeriods = previousHistory.filter((period) => period.through && period.through < effectiveDate);
  const openPeriod = previousHistory.filter((period) => !period.through).sort((a, b) => a.from.localeCompare(b.from)).at(-1);
  if (openPeriod && openPeriod.from < effectiveDate) closedPeriods.push({ ...openPeriod, through: before });
  const nextPeriod: HabitSchedulePeriod = {
    from: effectiveDate,
    through: null,
    status: status === "active" ? "active" : "paused",
    schedule,
    habitType: parameters.type,
    targetValue: parameters.targetValue,
    unit: parameters.unit,
  };
  return [...closedPeriods, nextPeriod].sort((a, b) => a.from.localeCompare(b.from));
}

export function habitEntrySucceeded(habit: Habit, entry: HabitEntry | undefined): boolean {
  if (!entry || entry.deletedAt || entry.status !== "completed") return false;
  const period = habitScheduleForDate(habit, entry.localDate);
  return (period?.habitType ?? habit.type) === "boolean" || entry.value >= (period?.targetValue ?? habit.targetValue);
}

export function habitEntryIsPartial(habit: Habit, entry: HabitEntry | undefined): boolean {
  return !!entry && !entry.deletedAt && !habitEntrySucceeded(habit, entry) &&
    (entry.status === "partial" || entry.value > 0);
}

export function habitScheduleForDate(
  habit: Habit,
  date: LocalDateKey,
): HabitSchedulePeriod | undefined {
  return inferredScheduleHistory(habit).find(
    (period) => period.from <= date && (!period.through || date <= period.through),
  ) ?? {
    from: habit.createdAt.slice(0, 10) as LocalDateKey,
    through: null,
    status: habit.status === "archived" || habit.status === "paused" ? "paused" : "active",
    schedule: habit.schedule,
    habitType: habit.type,
    targetValue: habit.targetValue,
    unit: habit.unit,
  };
}

export function habitParametersForDate(habit: Habit, date: LocalDateKey): {
  type: HabitType;
  targetValue: number;
  unit: string;
  schedule: HabitSchedule;
  status: HabitSchedulePeriod["status"];
} {
  const period = habitScheduleForDate(habit, date);
  return {
    type: period?.habitType ?? habit.type,
    targetValue: period?.targetValue ?? habit.targetValue,
    unit: period?.unit ?? habit.unit,
    schedule: period?.schedule ?? habit.schedule,
    status: period?.status ?? (habit.status === "active" ? "active" : "paused"),
  };
}

function weeklyTargetForWeek(habit: Habit, weekStart: LocalDateKey): number | null {
  let target: number | null = null;
  for (let offset = 0; offset < 7; offset++) {
    const date = addLocalDays(weekStart, offset);
    const parameters = habitParametersForDate(habit, date);
    if (parameters.status !== "active" || parameters.schedule.mode !== "xPerWeek") continue;
    target = Math.max(1, parameters.schedule.weeklyTarget ?? 1);
  }
  return target;
}

export function isHabitScheduledOn(habit: Habit, date: LocalDateKey): boolean {
  const period = habitScheduleForDate(habit, date);
  if (!period || period.status !== "active" || habit.deletedAt) return false;
  if (period.from > date || (period.through && period.through < date)) return false;
  const weekday = new Date(date + "T12:00:00").getDay();
  const mondayIndex = (weekday + 6) % 7;
  switch (period.schedule.mode) {
    case "daily":
    case "xPerWeek":
      return true;
    case "weekdays":
      return mondayIndex < 5;
    case "selectedWeekdays":
      return period.schedule.weekdays?.includes(mondayIndex) ?? false;
    case "custom": {
      const anchor = period.schedule.anchorDate;
      const interval = Math.max(1, period.schedule.interval ?? 1);
      const unit = period.schedule.intervalUnit ?? "day";
      if (!anchor) return false;
      if (unit === "day") {
        const days = Math.floor(
          (Date.parse(date + "T12:00:00Z") - Date.parse(anchor + "T12:00:00Z")) / 86_400_000,
        );
        return days >= 0 && days % interval === 0;
      }
      if (unit === "week") {
        const weeks = Math.floor(
          (Date.parse(date + "T12:00:00Z") - Date.parse(anchor + "T12:00:00Z")) / 604_800_000,
        );
        return weeks >= 0 && weeks % interval === 0 && mondayIndex ===
          (new Date(anchor + "T12:00:00").getDay() + 6) % 7;
      }
      const [year, month, day] = date.split("-").map(Number);
      const [anchorYear, anchorMonth, anchorDay] = anchor.split("-").map(Number);
      const monthDifference = (year - anchorYear) * 12 + month - anchorMonth;
      const lastDayOfMonth = new Date(year, month, 0, 12).getDate();
      const scheduledDay = Math.min(anchorDay, lastDayOfMonth);
      return monthDifference >= 0 && monthDifference % interval === 0 && day === scheduledDay;
    }
  }
}

export function habitWeeklyTargetMet(
  habit: Habit,
  entries: HabitEntry[],
  weekStart: LocalDateKey,
): boolean {
  const target = weeklyTargetForWeek(habit, weekStart);
  if (target === null) return false;
  const weekEnd = addLocalDays(weekStart, 6);
  const successfulDates = new Set(
    entries
      .filter((entry) => entry.localDate >= weekStart && entry.localDate <= weekEnd)
      .filter((entry) => habitEntrySucceeded(habit, entry))
      .map((entry) => entry.localDate),
  );
  return successfulDates.size >= target;
}

export function habitCurrentStreak(habit: Habit, entries: HabitEntry[], today: LocalDateKey): number {
  const entryByDate = new Map(entries.map((entry) => [entry.localDate, entry]));
  if (habit.schedule.mode === "xPerWeek") {
    const successfulDaysByWeek = new Map<LocalDateKey, Set<LocalDateKey>>();
    for (const entry of entries) {
      if (!habitEntrySucceeded(habit, entry)) continue;
      const weekday = (new Date(entry.localDate + "T12:00:00").getDay() + 6) % 7;
      const entryWeekStart = addLocalDays(entry.localDate, -weekday);
      const dates = successfulDaysByWeek.get(entryWeekStart) ?? new Set<LocalDateKey>();
      dates.add(entry.localDate);
      successfulDaysByWeek.set(entryWeekStart, dates);
    }
    const targetMet = (weekStart: LocalDateKey) => {
      const target = weeklyTargetForWeek(habit, weekStart);
      return target !== null && (successfulDaysByWeek.get(weekStart)?.size ?? 0) >= target;
    };
    const eligibleWeek = (weekStart: LocalDateKey) => weeklyTargetForWeek(habit, weekStart) !== null;
    const weekday = (new Date(today + "T12:00:00").getDay() + 6) % 7;
    let week = addLocalDays(today, -weekday);
    if (!eligibleWeek(week) || !targetMet(week)) week = addLocalDays(week, -7);
    let count = 0;
    for (let i = 0; i < 520; i++, week = addLocalDays(week, -7)) {
      if (!eligibleWeek(week)) continue;
      if (!targetMet(week)) break;
      count++;
    }
    return count;
  }

  let cursor = today;
  const entryToday = entryByDate.get(today);
  if (!entryToday && isHabitScheduledOn(habit, today)) cursor = addLocalDays(today, -1);
  let count = 0;
  for (let i = 0; i < 3660; i++, cursor = addLocalDays(cursor, -1)) {
    if (!isHabitScheduledOn(habit, cursor)) continue;
    const entry = entryByDate.get(cursor);
    if (!habitEntrySucceeded(habit, entry)) break;
    count++;
  }
  return count;
}

export function addLocalDays(date: LocalDateKey, amount: number): LocalDateKey {
  const [year, month, day] = date.split("-").map(Number);
  const result = new Date(year, month - 1, day + amount, 12);
  return (String(result.getFullYear()) + "-" +
    String(result.getMonth() + 1).padStart(2, "0") + "-" +
    String(result.getDate()).padStart(2, "0")) as LocalDateKey;
}
