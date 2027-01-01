export type NotificationDestination =
  | { kind: "today"; openMorning?: boolean; openEvening?: boolean }
  | { kind: "tasks"; taskId?: string }
  | { kind: "habits" }
  | { kind: "focus" }
  | { kind: "overview" }
  | null;

type NotificationExtra = Record<string, unknown> | null | undefined;

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function destinationForNotification(extra: NotificationExtra): NotificationDestination {
  if (!extra) return null;
  const kind = stringValue(extra.kind);
  if (kind === "focus") return { kind: "focus" };
  if (kind === "reminder") {
    const entityType = stringValue(extra.entityType);
    if (entityType === "task") return { kind: "tasks", taskId: stringValue(extra.entityId) };
    if (entityType === "habit") return { kind: "habits" };
    return null;
  }
  if (kind === "routine") {
    const category = stringValue(extra.category);
    if (category === "morning") return { kind: "today", openMorning: true };
    if (category === "evening") return { kind: "today", openEvening: true };
    if (category === "weekly") return { kind: "overview" };
  }
  return null;
}
