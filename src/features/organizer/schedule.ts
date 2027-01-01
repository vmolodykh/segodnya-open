import { z } from "zod";
import { alertPolicySchema } from "./alertPolicy";

export const scheduleSchema = z.object({
  repeat: z.enum(["once", "daily", "weekdays", "weekly", "biweekly", "monthly", "yearly", "interval"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).min(1).max(12),
  // Absolute instant is used by calendar-event offsets so DST cannot shift a reminder.
  onceAt: z.number().finite().int().positive().optional(),
  zone: z.string().refine((value) => { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }, "Неизвестный часовой пояс"),
  days: z.array(z.number().int().min(0).max(6)).default([]),
  monthDay: z.number().int().min(1).max(31).default(1),
  intervalDays: z.number().int().min(1).max(366).default(1),
  alertPolicy: alertPolicySchema.optional(),
});
export type ReminderSchedule = z.infer<typeof scheduleSchema>;

export type CalendarEventReminderSource = {
  id: string; title?: string; startDate: string; startTime?: string; allDay?: boolean;
  zone?: string; allDayNotifyTime?: string; reminderOffsetsMinutes?: number[]; deletedAt?: number;
};

/** Projects calendar reminders into the existing one-shot reminder scheduler format. */
export function calendarEventReminders(event: CalendarEventReminderSource) {
  if (event.deletedAt) return [];
  const zone = event.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const startTime = event.allDay ? (event.allDayNotifyTime || "09:00") : (event.startTime || "09:00");
  const offsets = [...new Set((event.reminderOffsetsMinutes || []).filter((value) => Number.isInteger(value) && value >= 0 && value <= 525600))].sort((a, b) => a - b);
  return offsets.map((offset) => {
    const eventAt = wallTimeInstants(event.startDate, startTime, zone)[0];
    if (!eventAt) return null;
    const onceAt = eventAt - offset * 60000;
    const [year, month, day, hour, minute] = localParts(onceAt, zone);
    const startDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    return {
      id: "calendar:" + event.id + ":" + offset, title: event.title || "Календарное событие", enabled: true,
      schedule: { repeat: "once" as const, startDate, times: [time], onceAt, zone, days: [], monthDay: 1, intervalDays: 1 },
      occurrences: [],
    };
  }).filter((item): item is NonNullable<typeof item> => item !== null);
}
const formatters = new Map<string, Intl.DateTimeFormat>();
function localParts(instant: number, zone: string): number[] {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
  return [Number(parts.year), Number(parts.month), Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)];
}

/** Same wall-clock minute tomorrow in the reminder's time zone. */
export function reminderTomorrow(now: number, zone: string): number {
  const [year, month, day, hour, minute] = localParts(now, zone);
  const tomorrow = Date.UTC(year, month - 1, day + 1, hour, minute);
  for (let shift = 0; shift <= 180; shift++) {
    const local = new Date(tomorrow + shift * 60000);
    const date = local.toISOString().slice(0, 10);
    const time = local.toISOString().slice(11, 16);
    const instant = wallTimeInstants(date, time, zone).find(candidate => candidate > now);
    if (instant !== undefined) return instant;
  }
  throw new Error("Не удалось выбрать время на завтра");
}
function serial(parts: number[]): number { return Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3] || 0, parts[4] || 0, parts[5] || 0); }

/** Resolve a calendar wall time. Nonexistent DST times are skipped; repeated times fire once. */
export function wallTimeInstants(date: string, time: string, zone: string): number[] {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const offsets = new Set([-36, -12, 0, 12, 36].map((hours) => {
    const sample = wall + hours * 3600000;
    return serial(localParts(sample, zone)) - sample;
  }));
  return [...offsets].map((offset) => wall - offset).filter((candidate) => {
    const p = localParts(candidate, zone);
    return p[0] === year && p[1] === month && p[2] === day && p[3] === hour && p[4] === minute;
  }).sort((a, b) => a - b).slice(0, 1);
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
export function nextOccurrences(input: unknown, after: number, count = 1): number[] {
  const schedule = scheduleSchema.parse(input);
  const [sy, sm, sd] = schedule.startDate.split("-").map(Number);
  const start = Date.UTC(sy, sm - 1, sd);
  const startCheck = new Date(start);
  if (dateKey(startCheck.getUTCFullYear(), startCheck.getUTCMonth() + 1, startCheck.getUTCDate()) !== schedule.startDate) throw new Error("Неверная дата начала");
  const current = localParts(after, schedule.zone);
  if (schedule.repeat === "once" && schedule.onceAt !== undefined) return schedule.onceAt > after ? [schedule.onceAt] : [];
  // UTC is used only as a calendar ordinal, never as the meaning of a local reminder time.
  const todayOrdinal = Date.UTC(current[0], current[1] - 1, current[2]);
  const result: number[] = [];
  for (let offset = 0; offset <= 366 * 5 && result.length < count; offset++) {
    const calendar = new Date(todayOrdinal + offset * 86400000);
    const y = calendar.getUTCFullYear(), m = calendar.getUTCMonth() + 1, d = calendar.getUTCDate();
    const key = dateKey(y, m, d), ordinal = calendar.getTime();
    if (ordinal < start) continue;
    const weekday = calendar.getUTCDay();
    const dayDifference = Math.round((ordinal - start) / 86400000);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const matches = schedule.repeat === "once" ? key === schedule.startDate
      : schedule.repeat === "daily" ? true
      : schedule.repeat === "weekdays" ? weekday > 0 && weekday < 6
      : schedule.repeat === "weekly" ? schedule.days.includes(weekday)
      : schedule.repeat === "biweekly" ? schedule.days.includes(weekday) && Math.floor(dayDifference / 7) % 2 === 0
      : schedule.repeat === "monthly" ? d === Math.min(schedule.monthDay, lastDay)
      : schedule.repeat === "yearly" ? m === sm && d === Math.min(sd, lastDay)
      : dayDifference % schedule.intervalDays === 0;
    if (!matches) continue;
    for (const time of [...new Set(schedule.times)].sort()) {
      for (const instant of wallTimeInstants(key, time, schedule.zone)) if (instant > after) result.push(instant);
    }
  }
  return result.sort((a, b) => a - b).slice(0, count);
}
