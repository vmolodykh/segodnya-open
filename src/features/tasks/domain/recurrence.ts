import type { LocalDateKey } from "../../../core/domain/entity";
import type { Task } from "./task";

function parts(key: LocalDateKey): [number, number, number] {
  return key.split("-").map(Number) as [number, number, number];
}

function keyOf(date: Date): LocalDateKey {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` as LocalDateKey;
}

function dateOf(key: LocalDateKey): Date {
  const [year, month, day] = parts(key);
  return new Date(year, month - 1, day, 12);
}

function addDays(key: LocalDateKey, count: number): LocalDateKey {
  const date = dateOf(key);
  date.setDate(date.getDate() + count);
  return keyOf(date);
}

function daysBetween(first: LocalDateKey, second: LocalDateKey): number {
  const [firstYear, firstMonth, firstDay] = parts(first);
  const [secondYear, secondMonth, secondDay] = parts(second);
  return Math.round((Date.UTC(secondYear, secondMonth - 1, secondDay) - Date.UTC(firstYear, firstMonth - 1, firstDay)) / 86_400_000);
}

function addCalendar(key: LocalDateKey, frequency: string, interval: number): LocalDateKey {
  const [, month, day] = parts(key);
  const next = dateOf(key);
  if (frequency === "daily") next.setDate(next.getDate() + interval);
  else if (frequency === "weekly") next.setDate(next.getDate() + 7 * interval);
  else if (frequency === "monthly") {
    next.setDate(1);
    next.setMonth(next.getMonth() + interval);
    next.setDate(Math.min(day, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
  } else if (frequency === "yearly") {
    next.setFullYear(next.getFullYear() + interval);
    if (next.getMonth() !== month - 1) next.setDate(0);
  } else next.setDate(next.getDate() + interval);
  return keyOf(next);
}

function nextWeekdayOccurrence(
  anchor: LocalDateKey,
  after: LocalDateKey,
  weekdays: number[],
  interval: number,
): LocalDateKey | null {
  const anchorDate = dateOf(anchor);
  const anchorMonday = addDays(anchor, -((anchorDate.getDay() + 6) % 7));
  for (let offset = 1; offset <= 3660; offset++) {
    const candidate = addDays(anchor, offset);
    if (candidate <= after) continue;
    const candidateDate = dateOf(candidate);
    const week = Math.floor(daysBetween(anchorMonday, candidate) / 7);
    if (week % interval === 0 && weekdays.includes(candidateDate.getDay())) return candidate;
  }
  return null;
}

export function nextTaskOccurrence(task: Task, completedOn: LocalDateKey): LocalDateKey | null {
  const rule = task.recurrenceRule;
  if (!rule) return null;

  const interval = Math.max(1, rule.interval);
  const anchor = (rule.afterCompletion ? completedOn : task.scheduledDate ?? completedOn) as LocalDateKey;
  const usesWeekdays = (rule.frequency === "weekly" || rule.frequency === "custom") && rule.weekdays.length > 0;
  let next: LocalDateKey | null;

  if (usesWeekdays) {
    const earliest = rule.afterCompletion ? addDays(anchor, interval * 7 - 1) : completedOn;
    next = nextWeekdayOccurrence(anchor, earliest, rule.weekdays, interval);
  } else if (rule.afterCompletion) {
    next = addCalendar(anchor, rule.frequency, interval);
  } else {
    next = null;
    for (let occurrence = 1; occurrence <= 3660; occurrence++) {
      const candidate = addCalendar(anchor, rule.frequency, interval * occurrence);
      if (candidate > completedOn) {
        next = candidate;
        break;
      }
    }
  }

  if (next && rule.endDate && next > rule.endDate) return null;
  return next;
}
