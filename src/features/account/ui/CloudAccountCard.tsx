import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { Cloud, LogOut, UserRound } from "lucide-react";
import { authService } from "../../../core/sync/authService";
import { firebaseConfigured } from "../../../core/platform/firebaseConfig";
import { cloudSyncService } from "../../../core/sync/cloudSyncService";
import { database } from "../../../core/database/database";
import { localDataService } from "../../../core/database/localDataService";
import type { SyncOperation } from "../../../core/sync/syncOperation";

function readableError(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  if (code.includes("popup-closed-by-user") || code.includes("userCanceled") || code.includes("user-cancelled")) return "Вход отменён.";
  if (code.includes("operation-not-allowed") || code.includes("provider-disabled")) return "Вход через Google ещё не включён в настройках Firebase.";
  if (code.includes("account-exists-with-different-credential")) return "Этот Google-адрес уже связан с другим способом входа.";
  if (code.includes("network-request-failed")) return "Нет соединения. Локальные данные сохранены на устройстве.";
  return error instanceof Error ? error.message : "Не удалось войти через Google.";
}

export function CloudAccountCard() {
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [localGuest, setLocalGuest] = useState(() => {
    try { return localStorage.getItem("segodnya.local-guest") === "1"; } catch { return false; }
  });
  const [syncInfo, setSyncInfo] = useState<{ state: string; lastSyncAt: string | null; error: string | null; queueLength: number; failedOperations: number; nextRetryAt: string | null }>({ state: "idle", lastSyncAt: null, error: null, queueLength: 0, failedOperations: 0, nextRetryAt: null });
  const [conflicts, setConflicts] = useState<SyncOperation[]>([]);
  const [databaseInfo, setDatabaseInfo] = useState<{ schemaVersion: number; databaseReady: boolean }>({ schemaVersion: 0, databaseReady: false });

  useEffect(() => authService.subscribe(setUser), []);
  useEffect(() => {
    const update = async () => {
      setSyncInfo(await cloudSyncService.diagnostics());
      setConflicts((await database.syncOperations.toArray()).filter((operation) => operation.conflict));
      setDatabaseInfo(await localDataService.diagnostics());
    };
    void update();
    const timer = window.setInterval(() => void update(), 2000);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("segodnya-sync-status", update);
    return () => { window.clearInterval(timer); window.removeEventListener("online", update); window.removeEventListener("offline", update); window.removeEventListener("segodnya-sync-status", update); };
  }, []);

  const signInWithGoogle = async () => {
    setBusy(true);
    setMessage("");
    try {
      await authService.signInWithGoogle();
      setLocalGuest(false);
      try { localStorage.removeItem("segodnya.local-guest"); } catch { /* Current session remains usable. */ }
      setMessage("Вход выполнен. Подключаем синхронизацию с этим Google-аккаунтом.");
    } catch (error) {
      setMessage(readableError(error));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await authService.signOut();
      setLocalGuest(true);
      try { localStorage.setItem("segodnya.local-guest", "1"); } catch { /* Local use still works for this session. */ }
      setMessage("Вы вышли из Google-аккаунта. Локальные данные на устройстве сохранены.");
    } catch (error) {
      setMessage(readableError(error));
    } finally {
      setBusy(false);
    }
  };

  const chooseLocalGuest = () => {
    setLocalGuest(true);
    try { localStorage.setItem("segodnya.local-guest", "1"); } catch { /* This screen remains usable for the current session. */ }
    setMessage("Гостевой режим включён. Данные останутся на этом устройстве.");
  };

  return <section className="settings-card">
    <h2><Cloud size={18} /> Аккаунт и синхронизация</h2>
    {!firebaseConfigured ? <>
      <p>Облачный вход ещё не настроен. Данные приложения продолжают храниться локально.</p>
      <p>Локальная база: {databaseInfo.databaseReady ? "готова" : "открывается"} · схема {databaseInfo.schemaVersion}</p>
      <button className="secondary-button" onClick={chooseLocalGuest}>Продолжить локально</button>
    </> : user ? <>
      <p><UserRound size={16} /> {user.isAnonymous ? "Гостевой аккаунт" : user.email ?? user.displayName ?? "Google-аккаунт подключён"}</p>
      <p>Идентификатор: {user.uid.slice(0, 8)}…</p>
      <p>Войди в этот Google-аккаунт на каждом устройстве. Дела, привычки и планы передаются через облако; без интернета очередь сохраняется на устройстве.</p>
      <div className="sync-diagnostics" aria-live="polite">
        <p>Состояние: {({ idle: "Готово", syncing: "Синхронизируем…", offline: "Офлайн · очередь сохранена", error: "Нужна проверка" } as const)[syncInfo.state as "idle" | "syncing" | "offline" | "error"] ?? "Ожидание"}</p>
        <p>Сеть: {navigator.onLine ? "подключена" : "офлайн"} · локальная база: {databaseInfo.databaseReady ? "готова" : "недоступна"} · схема {databaseInfo.schemaVersion}</p>
        <p>В очереди: {syncInfo.queueLength} · с ошибкой: {syncInfo.failedOperations}</p>
        {syncInfo.nextRetryAt && syncInfo.state === "error" && <p>Следующая автоматическая попытка: {new Date(syncInfo.nextRetryAt).toLocaleString("ru-RU")}</p>}
        {syncInfo.lastSyncAt && <p>Последняя успешная синхронизация: {new Date(syncInfo.lastSyncAt).toLocaleString("ru-RU")}</p>}
        {syncInfo.error && <p role="alert">{syncInfo.error}</p>}
        <button className="secondary-button" disabled={syncInfo.state === "syncing" || !navigator.onLine} onClick={() => void cloudSyncService.retry()}>Синхронизировать сейчас</button>
      </div>
      {user.isAnonymous && <button className="secondary-button" disabled={busy} onClick={() => void signInWithGoogle()}>Подключить Google-аккаунт</button>}
      {!user.isAnonymous && <button className="text-button" disabled={busy} onClick={() => void signOut()}><LogOut size={16} /> Выйти из аккаунта</button>}
      {conflicts.map((operation) => <div className="settings-card sync-conflict" key={operation.id}>
        <h3>Изменения в {({ task: "деле", taskStep: "шаге", habit: "привычке", habitEntry: "отметке привычки", focusSession: "фокус-сессии", project: "проекте", goal: "цели", area: "сфере", dailyPlan: "плане дня", weeklyPlan: "плане недели", weeklyOutcome: "результате недели", review: "обзоре", reminder: "напоминании" } as const)[operation.entityType]} совпали</h3>
        {operation.conflict?.fields.map((field) => <p key={field}><strong>{({ title: "Название", note: "Описание", deletedAt: "Удаление или восстановление", scheduledDate: "Дата", deadline: "Дедлайн", status: "Статус" } as Record<string, string>)[field] ?? field}:</strong> на устройстве — {String(operation.conflict?.local[field] ?? "—")}; в аккаунте — {String(operation.conflict?.remote[field] ?? "—")}</p>)}
        <div className="focus-actions"><button className="secondary-button" onClick={() => void cloudSyncService.resolveConflict(operation.id, "local")}>Оставить на устройстве</button><button className="secondary-button" onClick={() => void cloudSyncService.resolveConflict(operation.id, "remote")}>Взять из аккаунта</button></div>
      </div>)}
    </> : <>
      <p>{localGuest ? "Гостевой режим включён. Данные останутся на этом устройстве." : "Войди через Google на этом устройстве и в мобильном приложении, чтобы синхронизировать дела, привычки и планы. Создавать отдельный пароль для «Сегодня» не нужно."}</p>
      <p>Локальная база: {databaseInfo.databaseReady ? "готова" : "открывается"} · схема {databaseInfo.schemaVersion}</p>
      <button className="primary-button" disabled={busy} onClick={() => void signInWithGoogle()}>{busy ? "Подключаем Google…" : "Продолжить с Google"}</button>
      <button className="text-button" onClick={chooseLocalGuest}>Продолжить локально без аккаунта</button>
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
