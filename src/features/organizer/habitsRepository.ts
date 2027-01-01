import type { OrganizerRepository } from "./repository";
import { habitMarkSchema, habitPolicySchema, type HabitMark, type HabitRevision } from "./habitSchedule";

export type HabitPeriod = { id: string; day: string; at: number; clear: boolean };
export type Habit = {
  id: string;
  title: string;
  purpose: string;
  cue: string;
  description: string;
  order: number;
  archived: boolean;
  revisions: HabitRevision[];
  marks: Map<string, HabitMark>;
  periods: HabitPeriod[];
  history: Map<string, Map<string, HabitMark>>;
};
const entityId = (id: string) => `habit:${id}`;
const revisionId = (id: string, date: string) => `habit-policy:${id}:${date}`;
export const habitMarkId = (id: string, date: string, period = "") => `habit-mark:${id}:${date}${period ? ":" + period : ""}`;
const assignment = "assignment" as const;

export function readHabits(repo: Pick<OrganizerRepository, "entities">) {
  const entities = repo.entities().filter(item => item.kind === assignment && !item.deletedAt);
  const habits = new Map<string, Habit>();
  for (const item of entities) {
    if (item.organizerFeature !== "habit" || typeof item.habitId !== "string") continue;
    habits.set(item.habitId, {
      id: item.habitId, title: item.title || "Привычка", order: Number(item.manualOrder) || 0,
      purpose: String(item.habitPurpose || ""), cue: String(item.habitCue || ""), description: item.body || "",
      archived: item.habitArchived === true, revisions: [], marks: new Map(), periods: [], history: new Map(),
    });
  }
  for (const item of entities) {
    const habit = habits.get(String(item.habitId));
    if (!habit || typeof item.habitDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.habitDate)) continue;
    if (item.organizerFeature === "habitPolicy") {
      const revision = habitPolicySchema.safeParse(item.habitPolicy);
      if (revision.success) habit.revisions.push({ effectiveOn: item.habitDate, policy: revision.data });
    }
    if (item.organizerFeature === "habitPeriod" && typeof item.habitPeriod === "string" &&
        typeof item.habitResetAt === "number" && Number.isSafeInteger(item.habitResetAt)) {
      habit.periods.push({ id: item.habitPeriod, day: item.habitDate, at: item.habitResetAt, clear: item.habitClearHistory === true });
    }
  }
  for (const habit of habits.values()) {
    habit.periods.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    const clear = habit.periods.findLastIndex(period => period.clear);
    const ids = clear < 0 ? ["", ...habit.periods.map(period => period.id)] : habit.periods.slice(clear).map(period => period.id);
    habit.history = new Map(ids.map(id => [id, new Map<string, HabitMark>()]));
    habit.marks = habit.history.get(habit.periods.at(-1)?.id ?? "")!;
  }
  for (const item of entities) {
    const habit = habits.get(String(item.habitId));
    if (!habit || typeof item.habitDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.habitDate)) continue;
    if (item.organizerFeature === "habitMark" || item.organizerFeature === "habitPeriodMark") {
      const mark = habitMarkSchema.safeParse(item.habitMark);
      const id = typeof item.habitPeriod === "string" ? item.habitPeriod : "";
      const period = habit.periods.find(period => period.id === id);
      if (mark.success && (!period || item.habitDate >= period.day))
        habit.history.get(id)?.set(item.habitDate, mark.data);
    }
  }
  for (const item of entities) {
    if (item.organizerFeature !== "focusSession" || typeof item.habitDate !== "string") continue;
    const day = item.habitDate, habit = habits.get(String(item.habitId));
    const periodId = String(item.habitPeriod ?? "");
    const period = habit?.periods.find(entry => entry.id === periodId);
    const marks = habit?.history.get(periodId);
    const policy = habitPolicySchema.safeParse(item.focusHabitPolicy);
    const seconds = Number(item.focusSeconds);
    if (!marks || !policy.success || policy.data.type !== "duration" || !Number.isFinite(seconds) || seconds <= 0 ||
        (period && (day < period.day || Number(item.focusStartedAt) < period.at))) continue;
    const previous = marks.get(day);
    if (previous && previous.result !== "recorded") continue;
    marks.set(day, { result: "recorded", amount: Math.min(1_000_000, (previous?.amount ?? 0) + seconds / 60),
      comment: previous?.comment ?? "", policy: previous?.policy ?? policy.data });
  }
  for (const habit of habits.values()) habit.revisions.sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn));
  return [...habits.values()].filter(habit => habit.revisions.length > 0)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function saveHabit(repo: OrganizerRepository, habit: Pick<Habit, "id" | "title" | "order" | "archived" | "purpose" | "cue" | "description">,
  change?: HabitRevision) {
  const fields = { organizerFeature: "habit", habitId: habit.id, title: habit.title,
    manualOrder: habit.order, habitArchived: habit.archived, habitPurpose: habit.purpose, habitCue: habit.cue, body: habit.description };
  if (!change) {
    repo.patch(entityId(habit.id), assignment, fields);
    return;
  }
  repo.patchMany([
    { id: entityId(habit.id), kind: assignment, values: fields },
    { id: revisionId(habit.id, change.effectiveOn), kind: assignment, values: {
      organizerFeature: "habitPolicy", habitId: habit.id, habitDate: change.effectiveOn,
      habitPolicy: habitPolicySchema.parse(change.policy),
    } },
  ]);
}

export function saveHabitMark(repo: OrganizerRepository, habitId: string, date: string, mark: HabitMark | null, expectedPeriod = "") {
  const habit = readHabits(repo).find(item => item.id === habitId);
  const period = habit?.periods.at(-1);
  if (!habit || (period?.id ?? "") !== expectedPeriod || (period && date < period.day))
    throw new Error("Период привычки изменился");
  repo.patch(habitMarkId(habitId, date, expectedPeriod), assignment, mark ? {
    ...(expectedPeriod ? { habitPeriod: expectedPeriod } : {}),
    organizerFeature: expectedPeriod ? "habitPeriodMark" : "habitMark", habitId, habitDate: date,
    habitMark: habitMarkSchema.parse(mark), deletedAt: 0,
  } : { deletedAt: Date.now() });
}

export function removeHabit(repo: OrganizerRepository, habitId: string) {
  // A tombstone for the definition also hides marks made offline by an older session.
  repo.backup("Перед удалением привычки");
  const deletedAt = Date.now();
  const changes = repo.entities().filter(item => item.kind === assignment && item.habitId === habitId &&
    (item.organizerFeature === "habit" || item.organizerFeature === "habitPolicy" || ["habitMark", "habitPeriodMark", "habitPeriod"].includes(String(item.organizerFeature))) && !item.deletedAt)
    .map(item => ({ id: item.id, kind: assignment, values: { deletedAt } }));
  repo.patchMany(changes);
}

export async function restartHabits(repo: OrganizerRepository, ids: readonly string[], day: string, clear: boolean) {
  const habits = readHabits(repo).filter(habit => ids.includes(habit.id));
  if (!habits.length || habits.length !== new Set(ids).size) throw new Error("Список привычек изменился");
  const operation = crypto.randomUUID();
  const at = Math.max(Date.now(), ...habits.map(habit => (habit.periods.at(-1)?.at ?? 0) + 1));
  const changes: Parameters<OrganizerRepository["patchMany"]>[0][number][] = habits.map(habit => ({
    id: `habit-period:${habit.id}:${operation}`, kind: assignment, values: {
      organizerFeature: "habitPeriod", habitId: habit.id, habitDate: day, habitPeriod: operation,
      habitResetAt: at, habitClearHistory: clear,
    },
  }));
  if (clear) {
    for (const item of repo.entities()) {
      if (["habitMark", "habitPeriodMark"].includes(String(item.organizerFeature)) && ids.includes(String(item.habitId)) && item.habitMark != null)
        changes.push({ id: item.id, kind: assignment, values: { deletedAt: at, habitMark: null } });
    }
    await repo.patchWithProtectiveBackup("Перед сбросом истории привычек", changes);
    return;
  }
  repo.patchMany(changes);
}

export function habitReminderId(habit: Habit) {
  const period = habit.periods.at(-1);
  return "habit:" + habit.id + (period ? ":period:" + period.id : "");
}

export function habitIdFromReminder(id: string) {
  return id.slice("habit:".length).split(":period:", 1)[0];
}
