import { z } from "zod";
import { alertPolicySchema } from "./alertPolicy";

const dayMs = 86_400_000;
const dateKey = z.iso.date();
export const habitPolicySchema = z.object({
  startsOn: dateKey,
  type: z.enum(["check", "count", "duration", "limit"]),
  target: z.number().finite().min(0).max(1_000_000).nullable().default(null),
  unit: z.string().max(32).default(""),
  cadence: z.enum(["daily", "weekdays", "weekends", "selected", "weekly", "interval"]),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
  frequency: z.number().int().min(1).max(365),
  alertPolicy: alertPolicySchema.optional(),
  reminder: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  active: z.boolean(),
}).refine(policy => {
  if (policy.cadence === "selected" && !policy.weekdays.length) return false;
  if (policy.cadence === "weekly" && policy.frequency > 7) return false;
  return (policy.type !== "count" && policy.type !== "duration") || Number(policy.target) > 0;
});
export type HabitPolicy = z.infer<typeof habitPolicySchema>;
export type HabitRevision = { effectiveOn: string; policy: HabitPolicy };
export const habitMarkSchema = z.object({
  result: z.enum(["recorded", "failed", "skipped"]),
  amount: z.number().finite().min(0).max(1_000_000).nullable().default(null),
  comment: z.string().max(240).default(""),
  policy: habitPolicySchema.optional(),
});
export type HabitMark = z.infer<typeof habitMarkSchema>;
export type HabitStatus = "done" | "partial" | "failed" | "skipped" | "unmarked" | "unscheduled" | "future" | "paused";

export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, index) => String(part).padStart(index ? 2 : 4, "0")).join("-");
}
function calendarEpoch(date: string) { return Date.parse(date + "T00:00:00Z"); }
export function shiftDay(date: string, days: number) {
  return new Date(calendarEpoch(date) + days * dayMs).toISOString().slice(0, 10);
}
function weekday(date: string) { return new Date(calendarEpoch(date)).getUTCDay() || 7; }
export function startOfWeek(date: string) { return shiftDay(date, 1 - weekday(date)); }
export function rulesOn(revisions: readonly HabitRevision[], date: string) {
  return revisions.findLast(revision => revision.effectiveOn <= date)?.policy;
}
export function scheduledOn(policy: HabitPolicy, date: string) {
  if (!policy.active || date < policy.startsOn) return false;
  switch (policy.cadence) {
    case "weekdays": return weekday(date) <= 5;
    case "weekends": return weekday(date) > 5;
    case "selected": return policy.weekdays.includes(weekday(date));
    case "interval": return (calendarEpoch(date) - calendarEpoch(policy.startsOn)) % (dayMs * policy.frequency) === 0;
    default: return true;
  }
}
export function statusOn(policy: HabitPolicy | undefined, date: string, today: string, mark?: HabitMark): HabitStatus {
  if (date > today) return "future";
  policy = mark?.policy ?? policy;
  if (!policy || date < policy.startsOn) return "unscheduled";
  if (!policy.active) return "paused";
  if (!scheduledOn(policy, date)) return "unscheduled";
  if (!mark) return "unmarked";
  if (mark.result === "failed") return "failed";
  if (mark.result === "skipped") return "skipped";
  if (policy.type === "check" || policy.type === "limit" && policy.target === null) return "done";
  if (mark.amount === null) return "unmarked";
  if (policy.type === "limit") return mark.amount <= Number(policy.target) ? "done" : "failed";
  return mark.amount >= Number(policy.target) ? "done" : "partial";
}

export function summarizeHabit(revisions: readonly HabitRevision[], marks: ReadonlyMap<string, HabitMark>, start: string, end: string, today: string) {
  const totals = { planned: 0, done: 0, successes: 0, marked: 0, skipped: 0, failed: 0, unmarked: 0, current: 0, longest: 0 };
  const weeks = new Map<string, { goal: number; days: number; done: number; ended: boolean }>();
  const first = revisions[0]?.effectiveOn;
  if (!first) return totals;
  const until = end < today ? end : today;
  for (let date = start < first ? first : start; date <= until; date = shiftDay(date, 1)) {
    const mark = marks.get(date);
    const policy = mark?.policy ?? rulesOn(revisions, date);
    const status = statusOn(policy, date, today, mark);
    if (!policy || status === "paused" || status === "unscheduled") continue;
    if (status === "done") totals.successes++;
    if (mark) totals.marked++;
    if (status === "unmarked") totals.unmarked++;
    if (status === "skipped") totals.skipped++;
    if (status === "failed") totals.failed++;
    if (policy.cadence === "weekly") {
      const key = startOfWeek(date);
      const week = weeks.get(key) ?? { goal: policy.frequency, days: 0, done: 0, ended: shiftDay(key, 6) < today };
      week.days++;
      if (status === "done") week.done++;
      weeks.set(key, week);
    } else {
      totals.planned++;
      if (status === "done") { totals.done++; totals.current++; }
      else if (date !== today || status !== "unmarked") totals.current = 0;
      totals.longest = Math.max(totals.longest, totals.current);
    }
  }
  let currentWeeks = 0, longestWeeks = 0;
  for (const week of weeks.values()) {
    const goal = week.ended ? Math.min(week.goal, week.days) : week.goal;
    totals.planned += goal;
    totals.done += Math.min(goal, week.done);
    if (week.done >= goal) currentWeeks++;
    else if (week.ended) currentWeeks = 0;
    longestWeeks = Math.max(longestWeeks, currentWeeks);
  }
  if (revisions.at(-1)?.policy.cadence === "weekly") {
    totals.current = currentWeeks;
    totals.longest = longestWeeks;
  }
  return totals;
}
