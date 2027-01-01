import type { OrganizerState } from "./domain";
import { localDay, rulesOn, shiftDay, startOfWeek, statusOn } from "./habitSchedule";
import { habitReminderId, readHabits } from "./habitsRepository";
import { wallTimeInstants, type ReminderSchedule } from "./schedule";

export function habitReminderPayload(state: OrganizerState, now = new Date(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC") {
  const today = localDay(now);
  return readHabits({ entities: () => state.entities }).flatMap(habit => {
    const policy = rulesOn(habit.revisions, today);
    if (!policy?.active || !policy.reminder || habit.archived) return [];
    const repeat: ReminderSchedule["repeat"] = policy.cadence === "selected" || policy.cadence === "weekends" ? "weekly"
      : policy.cadence === "weekly" ? "daily" : policy.cadence;
    const days = policy.cadence === "weekends" ? [0, 6] : policy.weekdays.map(day => day % 7);
    const schedule: ReminderSchedule = { repeat, startDate: policy.startsOn, times: [policy.reminder], zone,
      days, monthDay: 1, alertPolicy: policy.alertPolicy, intervalDays: policy.cadence === "interval" ? policy.frequency : 1 };
    const weekStart = startOfWeek(today);
    const weekDays = Array.from({ length: 7 }, (_, index) => shiftDay(weekStart, index));
    const complete = (date: string) => statusOn(rulesOn(habit.revisions, date), date, today, habit.marks.get(date)) === "done";
    const skipWeek = policy.cadence === "weekly" && weekDays.filter(complete).length >= policy.frequency;
    // Android and Web schedule one recurring reminder. Completed instants replace
    // pending alarms; the next week remains eligible without opening the app.
    const suppressed = skipWeek ? weekDays : [today].filter(complete);
    const occurrences = suppressed.flatMap(date => wallTimeInstants(date, policy.reminder!, zone)
      .map(at => ({ at, state: "done", snoozeUntil: 0, recordedAt: 0 })));
    const id = habitReminderId(habit);
    const snoozed = state.entities.filter(entry => entry.kind === "occurrence" && entry.reminderId === id &&
      entry.state === "snoozed" && !entry.deletedAt && typeof entry.habitDay === "string" && !complete(entry.habitDay))
      .filter(entry => typeof entry.at === "number" && typeof entry.snoozeUntil === "number" && entry.snoozeUntil > now.getTime())
      .map(entry => ({ at: Number(entry.at), state: "snoozed", snoozeUntil: Number(entry.snoozeUntil), recordedAt: Number(entry.notificationActionAt) }));
    return [{ id, title: habit.title, enabled: true, schedule,
      allowDone: policy.type === "check" || policy.type === "limit" && policy.target === null,
      occurrences: [...occurrences, ...snoozed] }];
  });
}
