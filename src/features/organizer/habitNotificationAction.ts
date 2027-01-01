import { type OrganizerState } from "./domain";
import { habitMarkId, habitReminderId, readHabits } from "./habitsRepository";
import { localDay, rulesOn, scheduledOn } from "./habitSchedule";

export type HabitNotificationAction = {
  id: string; habitDay?: string; at: number; state: "done" | "snoozed"; snoozeUntil: number; recordedAt: number;
};

export function habitNotificationPatch(state: OrganizerState, action: HabitNotificationAction, today = localDay()) {
  const habit = readHabits({ entities: () => state.entities }).find(item => habitReminderId(item) === action.id);
  const date = action.habitDay;
  if (!habit || habit.archived || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return null;
  const policy = rulesOn(habit.revisions, date);
  if (!policy || !scheduledOn(policy, date) || !rulesOn(habit.revisions, today)?.active) return null;
  const period = habit.periods.at(-1);
  if (period && date < period.day) return null;
  const markId = habitMarkId(habit.id, date, period?.id);
  const mark = state.entities.find(item => item.id === markId);
  if ((Number(mark?.updatedAt) || 0) >= action.recordedAt) return null;
  if (action.state === "done") {
    if (policy.type !== "check" && (policy.type !== "limit" || policy.target !== null)) return null;
    return { id: markId, kind: "assignment" as const, fields: { organizerFeature: period ? "habitPeriodMark" : "habitMark", habitId: habit.id, habitDate: date,
      ...(period ? { habitPeriod: period.id } : {}), habitMark: { result: "recorded", amount: null, comment: habit.marks.get(date)?.comment ?? "", policy }, deletedAt: 0 } };
  }
  const id = `occurrence:${action.id}:${action.at}`;
  const existing = state.entities.find(item => item.id === id);
  if ((Number(existing?.notificationActionAt) || 0) >= action.recordedAt) return null;
  return { id, kind: "occurrence" as const, fields: { reminderId: action.id, habitDay: date, at: action.at, state: "snoozed",
    snoozeUntil: action.snoozeUntil, deletedAt: 0, notificationActionAt: action.recordedAt } };
}
