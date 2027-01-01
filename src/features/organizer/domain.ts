import { z } from "zod";
import { sameRtdbValue } from "../../core/sync/rtdbStateEquality";
import { scheduleSchema } from "./schedule";
import { calendarEventReminders } from "./schedule";
import { mergeTaskCollections, stampChangedTaskFields, taskForExplicitRestore, type SyncTask } from "../../core/sync/rtdbTaskMerge";

// Keep the wire kinds limited to the collections understood by the 1.0.6
// client. New organizer features are tagged assignment records so an older
// client round-trip cannot erase them.
export type OrganizerKind = "category" | "assignment" | "note" | "reminder" | "occurrence";
export type OrganizerEntity = SyncTask & { id: string; kind: OrganizerKind; title?: string; body?: string; deletedAt?: number; createdAt?: number };
export type OrganizerState = { schemaVersion: 1; entities: OrganizerEntity[] };
export const isCalendarEvent = (item: Record<string, unknown>) => item.organizerFeature === "calendarEvent" || item.organizerFeature === "calendarEventStartOnly";
export const emptyOrganizer = (): OrganizerState => ({ schemaVersion: 1, entities: [] });
const clock = z.object({ clock: z.number().finite(), deviceId: z.string(), baseRevision: z.number().finite() });
const calendarEventSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  allDay: z.boolean(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  zone: z.string().min(1).max(100),
  allDayNotifyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("09:00"),
  location: z.string().max(2000).optional(),
  note: z.string().max(200000).optional(),
  color: z.string().regex(/^#[\da-f]{6}$/i).default("#5873a1"),
  reminderOffsetsMinutes: z.array(z.number().int().min(0).max(525600)).max(12).default([]),
}).superRefine((event, context) => {
  const validDate = (value: string) => {
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!validDate(event.startDate) || !validDate(event.endDate)) context.addIssue({ code: "custom", message: "Неверная дата события" });
  if (event.endDate < event.startDate) context.addIssue({ code: "custom", message: "Дата окончания раньше даты начала" });
  if (!event.allDay && !event.startTime) context.addIssue({ code: "custom", message: "Укажите время начала" });
  if (!event.allDay && event.endDate === event.startDate && event.startTime && event.endTime && event.endTime < event.startTime) {
    context.addIssue({ code: "custom", message: "Время окончания раньше времени начала" });
  }
});
const entity = z.object({
  id: z.string().min(1).max(200), kind: z.enum(["category", "assignment", "note", "reminder", "occurrence", "calendarEvent", "preference"]),
  title: z.string().max(10000).optional(), body: z.string().max(2000000).optional(), richBody: z.string().max(4000000).optional(),
  createdAt: z.number().finite().optional(), updatedAt: z.number().finite().optional(),
  deletedAt: z.number().finite().optional(), fieldClocks: z.record(z.string(), clock).optional(),
  deletedFields: z.record(z.string(), clock).optional(),
}).passthrough().superRefine((value, context) => {
  if (value.kind === "reminder" && !scheduleSchema.safeParse(value.schedule).success) context.addIssue({ code: "custom", message: "Неверное расписание напоминания", path: ["schedule"] });
  if ((value.kind === "calendarEvent" || value.kind === "assignment" && isCalendarEvent(value))
    && (!String(value.title || "").trim() || !calendarEventSchema.safeParse(value).success)) context.addIssue({ code: "custom", message: "Неверное календарное событие" });
});
const stateSchema = z.object({ schemaVersion: z.literal(1), entities: z.array(entity).max(50000).default([]) }).refine((value) => new Set(value.entities.map((item) => item.id)).size === value.entities.length, "Повторяющиеся идентификаторы записей");
const collectionNames = { category: "categories", assignment: "assignments", note: "notes", reminder: "reminders", occurrence: "occurrences" } as const;

function toCompatibleEntity(raw: unknown): OrganizerEntity {
  if (!raw || typeof raw !== "object") return entity.parse(raw) as OrganizerEntity;
  const value = raw as Record<string, unknown>;
  if (value.kind === "calendarEvent") {
    const { kind: _kind, id, ...fields } = value;
    return entity.parse({ ...fields, createdAt: Number(fields.createdAt) || 1, updatedAt: Number(fields.updatedAt) || 1,
      id: `calendar:${String(id)}`, kind: "assignment", organizerFeature: "calendarEvent", calendarEventId: String(id) }) as OrganizerEntity;
  }
  if (value.kind === "preference") {
    const { kind: _kind, id, ...fields } = value;
    return entity.parse({ ...fields, createdAt: Number(fields.createdAt) || 1, updatedAt: Number(fields.updatedAt) || 1,
      id: `preference:${String(id)}`, kind: "assignment", organizerFeature: "navigationPreference", preferenceId: String(id) }) as OrganizerEntity;
  }
  return entity.parse(value) as OrganizerEntity;
}

export function parseOrganizer(value: unknown): OrganizerState {
  if (value === null || value === undefined) return emptyOrganizer();
  if (typeof value === "object" && "collections" in value && value.collections && typeof value.collections === "object") {
    const collections = value.collections as Record<string, unknown>;
    const entities: unknown[] = [];
    for (const [kind, name] of Object.entries(collectionNames)) {
      const items = collections[name]; if (items === null || items === undefined) continue;
      if (!Array.isArray(items)) throw new Error("Неверный формат коллекции");
      for (const item of items) {
        const parsed = toCompatibleEntity(item); if (parsed.kind !== kind) throw new Error("Неверный тип записи в коллекции"); entities.push(parsed);
      }
    }
    // Read data written by the briefly released 1.0.7 build and fold it into
    // the old, stable assignments collection before the next RTDB write.
    for (const [legacyName, legacyKind] of [["calendarEvents", "calendarEvent"], ["preferences", "preference"]] as const) {
      const items = collections[legacyName];
      if (items === undefined || items === null) continue;
      if (!Array.isArray(items)) throw new Error("Неверный формат коллекции");
      for (const item of items) entities.push(toCompatibleEntity({ ...(item as Record<string, unknown>), kind: legacyKind }));
    }
    const parsed = stateSchema.parse({ schemaVersion: "schemaVersion" in value ? value.schemaVersion : undefined, entities }) as OrganizerState;
    parsed.entities.sort((a, b) => a.id.localeCompare(b.id)); return parsed;
  }
  // RTDB drops empty arrays. Missing entities is an empty collection, not a format migration.
  const raw = value as { schemaVersion?: unknown; entities?: unknown[] };
  const parsed = stateSchema.parse({ ...raw, entities: Array.isArray(raw.entities) ? raw.entities.map(toCompatibleEntity) : raw.entities }) as OrganizerState;
  parsed.entities.sort((a, b) => a.id.localeCompare(b.id)); return parsed;
}
export function wireOrganizer(state: OrganizerState, revision = 0, previousProjection?: Record<string, unknown>) {
  const collections: Record<string, OrganizerEntity[]> = {};
  for (const [kind, name] of Object.entries(collectionNames)) collections[name] = state.entities.filter((item) => item.kind === kind).sort((a, b) => a.id.localeCompare(b.id));
  // These fields are sync metadata or presentation-only; changing order/timestamps must not churn alarms.
  const notificationEntity = (item: OrganizerEntity) => Object.fromEntries(Object.entries(item)
    .filter(([key]) => !["manualOrder", "createdAt", "updatedAt", "fieldClocks"].includes(key))) as OrganizerEntity;
  const projection = {
    reminders: [
      ...collections.reminders.map(notificationEntity),
      ...collections.assignments.filter((item) => isCalendarEvent(item) && !item.deletedAt)
        .flatMap((item) => calendarEventReminders({ ...item, id: String(item.calendarEventId || item.id) } as never)),
    ],
    occurrences: collections.occurrences.map(notificationEntity),
  };
  const unchanged = previousProjection && sameRtdbValue(previousProjection.reminders, projection.reminders)
    && sameRtdbValue(previousProjection.occurrences, projection.occurrences);
  return { schemaVersion: 1, revision, collections, notificationProjection: { ...projection, revision: unchanged ? Number(previousProjection.revision) || 0 : revision } };
}

export function patchEntity(state: OrganizerState, id: string, kind: OrganizerKind,
  values: Record<string, unknown>, deviceId: string, now = Date.now(), actionClock?: number): OrganizerState {
  const old = state.entities.find((item) => item.id === id);
  if (old && old.kind !== kind) throw new Error("Тип записи нельзя менять");
  const maxClock = state.entities.reduce((max, item) => Math.max(max, Number(item.updatedAt) || 0), 0);
  const next: OrganizerEntity = { ...(old ?? { id, kind, createdAt: now }), ...values, id, kind };
  for (const [field, value] of Object.entries(values)) if (value === undefined) delete next[field];
  const items = old ? state.entities.map((item) => item.id === id ? next : item) : [...state.entities, next];
  const stamped = stampChangedTaskFields(state.entities, items, deviceId, maxClock, actionClock ?? Math.max(now, maxClock + 1));
  return parseOrganizer({ schemaVersion: 1, entities: stamped.tasks });
}

export function restoreLegacyNotes(state: OrganizerState, deviceId: string): OrganizerState {
  let next = state;
  const legacyNotes = state.entities.filter((item) => item.kind === "note" && !item.notesUiVersion && (!!item.archived || !!item.deletedAt));
  for (const note of legacyNotes) next = patchEntity(next, note.id, "note", { archived: false, deletedAt: 0, notesUiVersion: 1 }, deviceId);
  return next;
}

// IDs derive from the losing revision rather than a random ID: both clients preserve one conflict copy.
function conflictId(id: string, device: string, revision: number): string {
  let hash = 0x6c62272e07bb014262b821756295c58dn;
  for (const char of `${id}\0${device}\0${revision}`) hash = BigInt.asUintN(128, (hash ^ BigInt(char.codePointAt(0)!)) * 0x1000000000000000000013bn);
  return `conflict:${hash.toString(16).padStart(32, "0")}`;
}

function mergeOccurrenceAction(merged: OrganizerEntity, left: OrganizerEntity, right: OrganizerEntity) {
  if (left.kind !== "occurrence" || right.kind !== "occurrence" || merged.deletedAt) return;
  const receipt = (entry: OrganizerEntity) => {
    const at = Number(entry.notificationActionAt) || 0;
    const actionClock = entry.fieldClocks?.notificationActionAt?.clock ?? at;
    const payloadClock = Math.max(entry.fieldClocks?.state?.clock ?? 0, entry.fieldClocks?.snoozeUntil?.clock ?? 0);
    return payloadClock <= actionClock ? at : 0;
  };
  const leftReceipt = receipt(left), rightReceipt = receipt(right);
  const completion = left.state === "done" && right.state !== "done" ? left
    : right.state === "done" && left.state !== "done" ? right : undefined;
  const winner = completion ?? (leftReceipt > rightReceipt ? left : rightReceipt > leftReceipt ? right : undefined);
  if (!winner || winner.deletedAt) return;
  const fieldClocks = { ...merged.fieldClocks }, deletedFields = { ...merged.deletedFields };
  for (const field of ["state", "snoozeUntil", "notificationActionAt"]) {
    if (Object.hasOwn(winner, field)) merged[field] = winner[field];
    else delete merged[field];
    const clock = winner.fieldClocks?.[field];
    if (clock) fieldClocks[field] = clock;
    else delete fieldClocks[field];
    const deleted = winner.deletedFields?.[field];
    if (deleted) deletedFields[field] = deleted;
    else delete deletedFields[field];
  }
  merged.fieldClocks = fieldClocks;
  merged.deletedFields = deletedFields;
}

export function mergeOrganizer(local: OrganizerState, remote: OrganizerState): OrganizerState {
  const result = mergeTaskCollections(local.entities, {}, remote.entities, {}, "organizer", "organizer");
  const entities = result.tasks as OrganizerEntity[];
  const localById = new Map(local.entities.map(item => [item.id, item]));
  const remoteById = new Map(remote.entities.map(item => [item.id, item]));
  for (const merged of entities) {
    if (merged.kind !== "occurrence") continue;
    const left = localById.get(merged.id), right = remoteById.get(merged.id);
    if (left && right) mergeOccurrenceAction(merged, left, right);
  }
  // Version 1.0.0 clients do not understand notesUiVersion. Do not allow their
  // stale archive/trash fields to override the new permanent-delete semantics.
  for (const merged of entities) {
    if (merged.kind !== "note") continue;
    const current = local.entities.find((item) => item.id === merged.id);
    const incoming = remote.entities.find((item) => item.id === merged.id);
    if (current?.kind !== "note" || current.notesUiVersion !== 1 || incoming?.kind !== "note" || incoming.notesUiVersion === 1) continue;
    merged.archived = current.archived ?? false;
    merged.deletedAt = current.deletedAt ?? 0;
    const clocks = { ...(merged.fieldClocks || {}) };
    for (const field of ["archived", "deletedAt"]) {
      const clock = current.fieldClocks?.[field];
      if (clock) clocks[field] = clock; else delete clocks[field];
    }
    merged.fieldClocks = clocks;
  }
  suppressClearedHabitMarks(entities);
  const copies: OrganizerEntity[] = [];
  const bodyConflicts = new Set(result.conflicts.filter((item) => item.field === "body").map((item) => item.taskId));
  for (const conflict of result.conflicts) {
    if (conflict.field !== "body" && (conflict.field !== "richBody" || bodyConflicts.has(conflict.taskId))) continue;
    const left = local.entities.find((item) => item.id === conflict.taskId);
    const right = remote.entities.find((item) => item.id === conflict.taskId);
    if (!left || !right || left.kind !== "note" || right.kind !== "note") continue;
    const merged = entities.find((item) => item.id === conflict.taskId);
    const field = conflict.field === "body" ? "body" : "richBody";
    const loser = merged?.[field] === left[field] ? right : left;
    const revision = loser.fieldClocks?.[field];
    if (!revision || !loser.body) continue;
    const id = conflictId(loser.id, revision.deviceId, revision.clock);
    if (entities.some((item) => item.id === id)) continue;
    copies.push(taskForExplicitRestore({ ...loser, id, title: `${loser.title || "Без названия"} · конфликтная копия`,
      conflictOf: loser.id, deletedAt: 0, pinned: false }, revision.deviceId, revision.baseRevision, revision.clock) as OrganizerEntity);
  }
  return parseOrganizer({ schemaVersion: 1, entities: [...entities, ...copies].sort((a, b) => a.id.localeCompare(b.id)) });
}

/** Period boundaries survive older clients because they use regular assignment records. */
function suppressClearedHabitMarks(entities: OrganizerEntity[]) {
  const periods = new Map<string, OrganizerEntity>();
  const clears = new Map<string, OrganizerEntity>();
  const compare = (left: OrganizerEntity, right: OrganizerEntity) =>
    Number(left.habitResetAt) - Number(right.habitResetAt) || String(left.habitPeriod).localeCompare(String(right.habitPeriod));
  for (const record of entities) {
    if (record.organizerFeature !== "habitPeriod" || record.deletedAt || typeof record.habitId !== "string" ||
        typeof record.habitPeriod !== "string" || !Number.isSafeInteger(record.habitResetAt)) continue;
    periods.set(record.habitId + ":" + record.habitPeriod, record);
    const previous = clears.get(record.habitId);
    if (record.habitClearHistory === true && (!previous || compare(previous, record) < 0)) clears.set(record.habitId, record);
  }
  for (const mark of entities) {
    if (mark.organizerFeature !== "habitMark" && mark.organizerFeature !== "habitPeriodMark") continue;
    const clear = clears.get(String(mark.habitId));
    if (!clear) continue;
    const period = periods.get(mark.habitId + ":" + mark.habitPeriod);
    if (period && compare(period, clear) >= 0) continue;
    // Reapply the reset to stale clients with newer clocks without generating another write clock.
    mark.deletedAt = Math.max(Number(mark.deletedAt) || 0, Number(clear.habitResetAt));
    delete mark.habitMark;
    const markClock = mark.fieldClocks?.habitMark;
    if (markClock) mark.deletedFields = { ...mark.deletedFields, habitMark: markClock };
  }
}