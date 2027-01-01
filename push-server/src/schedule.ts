import { nextOccurrences, scheduleSchema } from "../../src/features/organizer/schedule";
export type ReminderSource = { reminder: { id: string; title?: string; enabled?: boolean; deletedAt?: number; schedule: unknown }; occurrences: { at: number; state: string; snoozeUntil?: number }[] };
export function nextReminderAt(source: ReminderSource, after: number): number {
  if (!source.reminder.enabled || source.reminder.deletedAt) return 0;
  const schedule = scheduleSchema.parse(source.reminder.schedule);
  let cursor = after, candidate = 0;
  for (let index = 0; index < 1000; index++) {
    candidate = nextOccurrences(schedule, cursor)[0] || 0;
    if (!candidate || !source.occurrences.some((item) => item.at === candidate)) break;
    cursor = candidate;
  }
  for (const occurrence of source.occurrences) {
    const snoozed = Number(occurrence.snoozeUntil) || 0;
    if (occurrence.state === "snoozed" && snoozed > after && (!candidate || snoozed < candidate)) candidate = snoozed;
  }
  return candidate;
}
