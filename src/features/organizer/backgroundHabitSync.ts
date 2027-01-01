import { habitIdFromReminder } from "./habitsRepository";
import { mergeOrganizer, parseOrganizer, patchEntity } from "./domain";
import { habitNotificationPatch, type HabitNotificationAction } from "./habitNotificationAction";
import { sameRtdbValue } from "../../core/sync/rtdbStateEquality";

type QueuedAction = HabitNotificationAction & { key: string };
type Envelope = {
  schemaVersion: number; revision?: number;
  collections: { assignments?: unknown[] };
};

export function applyQueuedHabitMarks(raw: Envelope | null, actions: QueuedAction[], today: string) {
  if (!raw || raw.schemaVersion !== 1 || !raw.collections) throw new Error("Unsupported organizer envelope");
  const remote = parseOrganizer(raw);
  let state = remote;
  const changed = new Set<string>();
  const acknowledged: string[] = [];
  for (const action of actions.sort((a, b) => a.recordedAt - b.recordedAt)) {
    if (action.state !== "done" || !action.id.startsWith("habit:")) throw new Error("Unsupported habit action");
    const habitId = habitIdFromReminder(action.id);
    const definition = state.entities.find(entity => entity.id === "habit:" + habitId && entity.organizerFeature === "habit");
    // The local definition or its initial policy may still be queued by the foreground client.
    if (!definition || (!definition.deletedAt && !definition.habitArchived && !state.entities.some(entity =>
      entity.organizerFeature === "habitPolicy" && entity.habitId === habitId &&
      typeof entity.habitDate === "string" && entity.habitDate <= (action.habitDay ?? today)))) continue;
    acknowledged.push(action.key);
    const patch = habitNotificationPatch(state, action, today);
    if (!patch) continue;
    const proposed = patchEntity(state, patch.id, patch.kind, patch.fields, "android-notification", action.recordedAt, action.recordedAt);
    state = mergeOrganizer(proposed, state);
    changed.add(patch.id);
  }
  if (sameRtdbValue(state, remote)) return { replacement: null, acknowledged };
  const assignments = raw.collections.assignments ?? [];
  const updated = new Map(state.entities.filter(entity => changed.has(entity.id)).map(entity => [entity.id, entity]));
  const next = assignments.map(entry => {
    const id = (entry as { id: string }).id;
    const replacement = updated.get(id);
    updated.delete(id);
    return replacement ?? entry;
  });
  return { replacement: { ...raw, revision: (Number(raw.revision) || 0) + 1,
    collections: { ...raw.collections, assignments: [...next, ...updated.values()] } }, acknowledged };
}
