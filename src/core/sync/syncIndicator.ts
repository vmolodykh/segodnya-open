export type SyncIndicatorState = "local" | "offline" | "syncing" | "pending" | "error" | "synced" | "connecting";
export type SyncIndicator = { state: SyncIndicatorState; label: string; description: string };
type SyncStatus = { state: "idle" | "syncing" | "offline" | "error"; lastSyncAt: string | null; error: string | null };

type SyncIndicatorInput = {
  authenticated: boolean;
  online: boolean;
  status?: SyncStatus;
  queueLength?: number;
  failedOperations?: number;
};

export function getSyncIndicator(input: SyncIndicatorInput): SyncIndicator {
  if (!input.authenticated) return { state: "local", label: "Локально", description: "Войди в Google-аккаунт, чтобы включить синхронизацию." };
  if (!input.online) return { state: "offline", label: "Офлайн", description: "Изменения сохранены на устройстве и отправятся при подключении." };
  if (input.status?.state === "syncing") return { state: "syncing", label: "Синхронизация…", description: "Передаём изменения между устройствами." };
  if (input.status?.state === "error" || (input.failedOperations ?? 0) > 0) return { state: "error", label: "Ошибка синхронизации", description: input.status?.error ?? "Некоторые изменения требуют повторной отправки." };
  if ((input.queueLength ?? 0) > 0) return { state: "pending", label: "Ожидает отправки", description: "Изменения сохранены и ждут синхронизации." };
  if (input.status?.lastSyncAt) return { state: "synced", label: "Синхронизировано", description: `Последняя синхронизация: ${new Date(input.status.lastSyncAt).toLocaleString("ru-RU")}.` };
  return { state: "connecting", label: "Подключаем…", description: "Проверяем связь с облаком." };
}
