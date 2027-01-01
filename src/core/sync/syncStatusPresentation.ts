export type SyncStatusKind = "online" | "syncing" | "pending" | "offline" | "error" | "local";

export type SyncStatusPresentation = {
  kind: SyncStatusKind;
  visibleLabel: string;
  accessibleLabel: string;
  title: string;
  className: string;
};

/** UI-only wording and semantics. It does not decide whether data was persisted. */
export function syncStatusPresentation(kind: string, detail: string): SyncStatusPresentation {
  const fullDetail = detail.trim() || "Локально";
  let normalized: SyncStatusKind = ["online", "syncing", "pending", "offline", "error"].includes(kind)
    ? kind as SyncStatusKind
    : "local";

  if (normalized !== "error" && /офлайн|нет подключения|нет интернета/i.test(fullDetail)) normalized = "offline";
  else if (normalized !== "error" && /неотправлен|ожидает отправки|ожидают отправки/i.test(fullDetail)) normalized = "pending";

  const labels: Record<SyncStatusKind, string> = {
    online: "Синхронизировано",
    syncing: "Идёт синхронизация",
    pending: "Есть изменения, ожидающие отправки",
    offline: "Нет подключения к интернету",
    error: fullDetail === "Локально" ? "Ошибка синхронизации" : fullDetail,
    local: fullDetail,
  };
  const visible: Record<SyncStatusKind, string> = {
    online: "",
    syncing: "Синхронизация",
    pending: "Ожидают отправки",
    offline: "Офлайн",
    error: "Ошибка",
    local: "Локально",
  };
  const accessibleLabel = `${labels[normalized] === fullDetail ? fullDetail : `${labels[normalized]}. ${fullDetail}`}. Открыть настройки синхронизации`;
  return {
    kind: normalized,
    visibleLabel: visible[normalized],
    accessibleLabel,
    title: fullDetail,
    className: `cloud-btn ${normalized}`,
  };
}
