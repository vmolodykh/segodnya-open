import { quietHoursSchema } from "./alertPolicy";
import { isCalendarEvent } from "./domain";
import { habitReminderPayload } from "./habitReminders";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { OrganizerRepository } from "./repository";
import type { OrganizerState } from "./domain";
import { calendarEventReminders, nextOccurrences, reminderTomorrow, scheduleSchema } from "./schedule";
import type { NotificationControl } from "./notificationControl";
import { defaultNotificationPreferences, settingsRepository } from "../tasks/data/settingsRepository";
import { notificationService } from "../../core/platform/notificationService";

export type NativeStatus = {
  notificationsAllowed: boolean; exactAlarmsAllowed: boolean; scheduledCount?: number; nextAlarmAt?: number;
  scheduleErrorCount?: number; scheduleAttemptCount?: number; lastScheduleFailureReason?: string;
  appNotificationsEnabled?: boolean; notificationChannelExists?: boolean; notificationChannelImportance?: number;
  lastAlarmFiredAt?: number; lastNotificationPostedAt?: number; lastNotificationResult?: string;
};
const NativeAlarms = registerPlugin<{
  replaceSchedules(options: { scope: string; reminders: unknown[] }): Promise<NativeStatus>;
  status(): Promise<NativeStatus>;
  fullScreenAlarmAccess(options: { openSettings?: boolean }): Promise<{ available: boolean }>;
  authorizeAction(options: { id: string; scope: string; at: string; action: string; proof: string }): Promise<{ allowed: boolean }>;
  dismissOccurrence(options: { id: string }): Promise<void>;
  queuedActions(options: { scope: string }): Promise<{ actions: NativeReminderAction[]; nativeHabitSync?: boolean }>;
  addListener(event: "actionQueued", callback: () => void): Promise<{ remove(): Promise<void> }>;
  acknowledgeAction(options: { scope: string; key: string }): Promise<{ saved: boolean }>;
}>("OrganizerNotifications");

type NativeReminderAction = {
  key: string; scope: string; id: string; habitDay?: string; at: number;
  state: "done" | "snoozed"; snoozeUntil: number; recordedAt: number;
};

export function fullScreenAlarmAccess(openSettings = false) { return NativeAlarms.fullScreenAlarmAccess({ openSettings }); }
export async function nativeNotificationDiagnostics(): Promise<NativeStatus> { return NativeAlarms.status(); }
export async function openExactAlarmSettings(): Promise<void> { await LocalNotifications.changeExactNotificationSetting(); }
function nativeStatusMessage(status: NativeStatus, expected: number): string {
  if (!status.notificationsAllowed) return "Уведомления Android запрещены";
  if (status.appNotificationsEnabled === false) return "Уведомления приложения отключены в настройках Android";
  if (status.notificationChannelExists === false) return "Канал напоминаний Android не создан. Повторно включите уведомления";
  if (Number(status.notificationChannelImportance) === 0) return "Канал «Напоминания» отключён в настройках Android";
  if (status.lastScheduleFailureReason === "exact_alarm_permission_denied") return "Android запретил точное расписание. Разрешите будильники в настройках приложения";
  if (status.lastScheduleFailureReason === "notifications_permission_denied") return "Разрешите приложению показывать уведомления в настройках Android";
  if ((status.scheduleErrorCount || 0) > 0) return "Android не смог поставить часть напоминаний. Проверьте диагностику и разрешения.";
  if (expected > 0 && (status.scheduledCount || 0) === 0) return "Android не подтвердил запланированные напоминания. Откройте диагностику устройства.";
  if (!status.exactAlarmsAllowed) return "Уведомления включены; Android может задерживать время";
  return "Напоминания запланированы на этом устройстве";
}

export function nativeReminderPayload(state: OrganizerState, globallyEnabled = true, includeHabits = true): unknown[] {
  if (!globallyEnabled) return [];
  const reminders = state.entities.filter((entity) => entity.kind === "reminder" && !entity.deletedAt).map((reminder) => ({
    id: reminder.id, title: reminder.title || "Напоминание", schedule: reminder.schedule,
    enabled: !!reminder.enabled, occurrences: state.entities.filter((entity) => entity.kind === "occurrence" && !entity.deletedAt && entity.reminderId === reminder.id)
      .map((entity) => ({ at: entity.at, state: entity.state, snoozeUntil: entity.snoozeUntil || 0, recordedAt: Number(entity.notificationActionAt || entity.updatedAt || 0) })),
  }));
  const calendar = state.entities.filter((entity) => entity.kind === "assignment" && isCalendarEvent(entity) && !entity.deletedAt)
    .flatMap((event) => calendarEventReminders({ ...event, id: String(event.calendarEventId || event.id) } as never));
  const quiet = quietHoursSchema.safeParse(state.entities.find(entity =>
    entity.kind === "assignment" && entity.preferenceId === "quietHours" && !entity.deletedAt)?.value);
  const personal = [...reminders, ...(includeHabits ? habitReminderPayload(state) : [])];
  return [...personal.map(reminder => ({ ...reminder, quietHours: quiet.success ? quiet.data : undefined })), ...calendar];
}

export function setupOrganizerNotifications(repo: OrganizerRepository, control: NotificationControl, showStatus: (message: string) => void,
  openReminder: (id: string) => void, getToken: () => Promise<string | null>, notifyResult: (message: string) => void = showStatus) {
  let lastPayload = "", sequence = Promise.resolve();
  let pushScope = repo.scopeUid(), lastPushPayload = "", pushTimer: ReturnType<typeof setTimeout> | null = null;
  type PushConfig = { enabled?: boolean; vapidPublicKey?: string; registrationUrl?: string; refreshUrl?: string };
  let pushConfig: PushConfig | null = null;
  async function configuration(force = false): Promise<PushConfig> {
    if (import.meta.env.MODE === "e2e") return { enabled: false };
    if (pushConfig && !force) return pushConfig;
    const response = await fetch("/push-config.json", { cache: "no-store" });
    if (!response.ok) return {};
    pushConfig = await response.json() as PushConfig; return pushConfig;
  }
  function updatePushScope() {
    if (Capacitor.isNativePlatform() || !("serviceWorker" in navigator)) return;
    const uid = repo.scopeUid(), changed = uid !== pushScope; pushScope = uid;
    void navigator.serviceWorker.ready.then(async (registration) => {
      registration.active?.postMessage({ type: "SET_PUSH_SCOPE", uid });
      registration.active?.postMessage({ type: "SET_NOTIFICATION_ENABLED", uid, enabled: control.enabled });
      if (changed) {
        const subscription = await registration.pushManager?.getSubscription();
        await subscription?.unsubscribe();
        for (const notification of await registration.getNotifications()) notification.close();
        lastPushPayload = "";
      }
    }).catch(() => { /* Browser capability is reported when the user enables notifications. */ });
  }
  async function refreshPushProjection() {
    const uid = repo.scopeUid(); if (!control.ready || !uid || repo.status !== "Синхронизировано") return;
    const signature = JSON.stringify({ uid, enabled: control.enabled, payload: nativeReminderPayload(repo.notificationSnapshot(), control.enabled, false) });
    if (signature === lastPushPayload) return;
    const config = await configuration(); if (!config.enabled || !config.refreshUrl) return;
    const token = await getToken(); if (!token || uid !== repo.scopeUid()) return;
    const response = await fetch(config.refreshUrl, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) { showStatus("Напоминания сохранены. Сервер Web Push пока не подтвердил новое расписание."); return; }
    lastPushPayload = signature;
  }
  const queuePushRefresh = () => {
    if (!control.ready) return;
    updatePushScope(); if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushTimer = null; void refreshPushProjection().catch(() => showStatus("Нет связи с сервером Web Push. Локальное расписание сохранено.")); }, 700);
  };
  function reconcile() {
    if (!control.ready || !Capacitor.isNativePlatform() || control.accountUid !== repo.scopeUid()) return;
    // Preserve the native schedule while an account is loading its first snapshot.
    if (repo.scopeUid() && !repo.syncDiagnostics().ready) return;
    const payload = nativeReminderPayload(repo.notificationSnapshot(), control.enabled), scope = repo.scopeUid() || "guest";
    const signature = JSON.stringify({ scope, payload }); if (signature === lastPayload) return;
    lastPayload = signature;
    sequence = sequence.then(async () => {
      if (signature !== lastPayload || scope !== (repo.scopeUid() || "guest") || control.accountUid !== repo.scopeUid()) return;
      try {
        const status = await NativeAlarms.replaceSchedules({ scope, reminders: payload });
        const expected = payload.filter((entry) => (entry as { enabled?: boolean }).enabled).length;
        showStatus(nativeStatusMessage(status, expected));
      } catch (error) { lastPayload = ""; showStatus(error instanceof Error ? error.message : "Не удалось сохранить системное расписание"); }
    });
  }
  repo.addEventListener("change", reconcile);
  repo.addEventListener("sync-ready", reconcile); reconcile();
  repo.addEventListener("change", queuePushRefresh); repo.addEventListener("status", queuePushRefresh); updatePushScope();
  let globalApply = Promise.resolve(); let appliedEnabled: boolean | null = null;
  const applyGlobalState = (enabled: boolean) => {
    const operation = globalApply.catch(() => undefined).then(async () => {
      if (appliedEnabled === enabled) return;
      const current = await settingsRepository.get();
      const saved = await settingsRepository.update({ notifications: { ...defaultNotificationPreferences, ...current.notifications, enabled } });
      if (Capacitor.isNativePlatform()) await notificationService.applyPreferences(saved.notifications ?? defaultNotificationPreferences, false);
      if (!enabled && !Capacitor.isNativePlatform() && "serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.ready;
        for (const notification of await registration.getNotifications()) notification.close();
        registration.active?.postMessage({ type: "SET_NOTIFICATION_ENABLED", uid: repo.scopeUid(), enabled: false });
      }
      appliedEnabled = enabled; lastPayload = ""; lastPushPayload = "";
      if (Capacitor.isNativePlatform()) reconcile();
      queuePushRefresh();
      (window as Window & { __segodnyaNotificationsReady?: boolean }).__segodnyaNotificationsReady = control.ready;
      window.dispatchEvent(new CustomEvent("segodnya-notifications-global-change", { detail: { enabled } }));
    });
    globalApply = operation;
    return operation;
  };
  control.addEventListener("change", (event) => {
    const enabled = (event as CustomEvent<{ enabled: boolean }>).detail.enabled;
    void applyGlobalState(enabled).catch(() => showStatus("Настройка сохранена; расписание обновится после повторной попытки."));
  });
  control.addEventListener("ready", () => {
    void applyGlobalState(control.enabled).then(() => {
      (window as Window & { __segodnyaNotificationsReady?: boolean }).__segodnyaNotificationsReady = true;
      reconcile(); queuePushRefresh(); window.dispatchEvent(new Event("segodnya-notifications-ready"));
    }).catch(() => showStatus("Не удалось применить общую настройку уведомлений."));
  });
  control.addEventListener("error", (event) => showStatus((event as CustomEvent<string>).detail));
  let pendingAction: { id: string; scope: string; at: number; action: string; proof: string } | undefined;
  const applyNotificationAction = async () => {
    if (!pendingAction || !control.ready) return;
    const { id, scope, at: notifiedAt, action, proof } = pendingAction;
    if (scope !== (repo.scopeUid() || "guest")) return;
    const items = repo.notificationSnapshot().entities;
    const reminder = items.find(item => item.id === id && item.kind === "reminder" && !item.deletedAt && item.enabled);
    pendingAction = undefined;
    if (!reminder) return;
    const at = Number(items.find(item => item.kind === "occurrence" && item.reminderId === id &&
      item.state === "snoozed" && item.snoozeUntil === notifiedAt && !item.deletedAt)?.at) || notifiedAt;
    const base = items.find(item => item.kind === "occurrence" && item.reminderId === id && item.at === at && !item.deletedAt);
    if (base?.state === "done") return;
    try { if (!base && !nextOccurrences(reminder.schedule, at - 1, 1).includes(at)) return; }
    catch { return; }
    const proofPayload = { id, scope, at: String(notifiedAt), action, proof };
    let trusted = false;
    if (proof) {
      try {
        if (Capacitor.isNativePlatform()) trusted = (await NativeAlarms.authorizeAction(proofPayload)).allowed;
        else if (navigator.serviceWorker.controller) trusted = await new Promise<boolean>((resolve) => {
          const channel = new MessageChannel();
          const timer = setTimeout(() => { channel.port1.close(); resolve(false); }, 1500);
          channel.port1.onmessage = ({ data }) => { clearTimeout(timer); channel.port1.close(); resolve(data === true); };
          navigator.serviceWorker.controller?.postMessage({ type: "VERIFY_REMINDER_ACTION", ...proofPayload }, [channel.port2]);
        });
      } catch { /* unverified actions still require an explicit gesture */ }
    }
    const save = async (delay?: number, label?: string): Promise<boolean> => {
      if (scope !== (repo.scopeUid() || "guest")) return false;
      const latest = repo.notificationSnapshot().entities;
      if (!latest.some(item => item.id === id && item.kind === "reminder" && !item.deletedAt && item.enabled)) return false;
      if (latest.some(item => item.kind === "occurrence" && item.reminderId === id && item.at === at && item.state === "done" && !item.deletedAt)) return false;
      try {
        const now = Date.now();
        const until = delay === -1 ? reminderTomorrow(now, scheduleSchema.parse(reminder.schedule).zone) : now + (delay || 0) * 60000;
        repo.patch(`occurrence:${id}:${at}`, "occurrence", {
          reminderId: id, at, deletedAt: 0, state: delay ? "snoozed" : "done",
          snoozeUntil: delay ? until : 0, notificationActionAt: now,
        });
        await repo.flushLocalStorage();
        void repo.flush();
        if (Capacitor.isNativePlatform()) void NativeAlarms.dismissOccurrence({ id }).catch(() => {});
        notifyResult(delay === -1 ? "Напомним завтра" : delay ? `Напомним через ${label}` : "Выполнено");
        return true;
      } catch { notifyResult("Не удалось подтвердить сохранение действия."); return false; }
    };
    if (action === "done") {
      if (trusted || confirm("Отметить это напоминание выполненным?")) await save();
      return;
    }
    document.getElementById("notificationSnoozeDialog")?.remove();
    const dialog = document.createElement("dialog");
    dialog.id = "notificationSnoozeDialog";
    dialog.className = "notification-snooze-sheet";
    dialog.setAttribute("aria-labelledby", "snoozeSheetTitle");
    const heading = document.createElement("h2");
    heading.id = "snoozeSheetTitle"; heading.textContent = "Отложить напоминание";
    const description = document.createElement("p"); description.textContent = "Когда напомнить снова?";
    const grid = document.createElement("div"); grid.className = "notification-snooze-choices";
    dialog.append(heading, description, grid);
    const choices = [[5, "5 минут"], [10, "10 минут"], [15, "15 минут"], [30, "30 минут"], [60, "1 час"], [180, "3 часа"], [-1, "Завтра"]] as const;
    for (const [delay, label] of choices) {
      const choice = document.createElement("button");
      choice.className = "account-btn"; choice.textContent = label;
      choice.onclick = async () => {
        const buttons = [...dialog.querySelectorAll("button")];
        buttons.forEach(button => { button.disabled = true; });
        if (await save(delay, label)) dialog.close();
        else buttons.forEach(button => { button.disabled = false; });
      };
      grid.append(choice);
    }
    const cancel = document.createElement("button");
    cancel.className = "account-btn"; cancel.textContent = "Отмена"; cancel.onclick = () => dialog.close();
    dialog.append(cancel);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog); dialog.showModal();
  };
  control.addEventListener("ready", () => { void applyNotificationAction(); });
  const handleReminder = (url: URL, id: string) => {
    const action = url.searchParams.get("action"), scope = url.searchParams.get("scope");
    const at = Number(url.searchParams.get("at"));
    if ((action === "done" || action === "snooze") && scope && Number.isSafeInteger(at) && at > 0 && at <= Date.now()) {
      pendingAction = { id, scope, at, action, proof: url.searchParams.get("proof") || "" }; void applyNotificationAction();
    } else openReminder(id);
  };
  if (Capacitor.isNativePlatform()) {
    let draining = false;
    const drainActions = async () => {
      if (draining || !control.ready || control.accountUid !== repo.scopeUid()) return;
      draining = true;
      try {
        const scope = repo.scopeUid() || "guest";
        const { actions, nativeHabitSync } = await NativeAlarms.queuedActions({ scope });
        if (!actions.length || scope !== (repo.scopeUid() || "guest")) return;
        if (scope !== "guest" && !repo.syncDiagnostics().ready) return;
        const applied: NativeReminderAction[] = [];
        for (const action of actions.sort((a, b) => a.recordedAt - b.recordedAt)) {
          if (scope !== (repo.scopeUid() || "guest") || action.scope !== scope) return;
          if (nativeHabitSync && action.state === "done" && action.id.startsWith("habit:")) continue;
          if (repo.applyNotificationAction(action)) applied.push(action);
        }
        if (!applied.length) return;
        await repo.flushLocalStorage();
        if (scope !== (repo.scopeUid() || "guest")) return;
        await NativeAlarms.replaceSchedules({ scope, reminders: nativeReminderPayload(repo.notificationSnapshot(), control.enabled) });
        for (const action of applied) {
          if (scope !== (repo.scopeUid() || "guest")) return;
          const { saved } = await NativeAlarms.acknowledgeAction({ scope, key: action.key });
          if (!saved) throw new Error("Android notification action remains queued");
        }
        void repo.flush();
      } catch { showStatus("Действие сохранено на устройстве. Повторим синхронизацию."); }
      finally { draining = false; }
    };
    void NativeAlarms.addListener("actionQueued", () => { void drainActions(); });
    control.addEventListener("ready", () => { void drainActions(); });
    repo.addEventListener("sync-ready", () => { void drainActions(); });
    repo.addEventListener("status", () => { if (repo.syncDiagnostics().ready) void drainActions(); });
    const activeDrain = () => { if (document.visibilityState === "visible") void drainActions(); };
    document.addEventListener("visibilitychange", activeDrain);
    setInterval(activeDrain, 15000);
    const handleUrl = (url: string) => { try { const parsed = new URL(url); if (parsed.protocol === "segodnya:" && parsed.hostname === "reminder") handleReminder(parsed, decodeURIComponent(parsed.pathname.slice(1))); } catch { /* unrelated URL */ } };
    void App.addListener("appUrlOpen", ({ url }) => handleUrl(url));
    void App.getLaunchUrl().then((result) => { if (result?.url) handleUrl(result.url); });
    void App.addListener("appStateChange", ({ isActive }) => { if (isActive) { lastPayload = ""; reconcile(); void drainActions(); } });
  }

  async function webTick() {
    if (!control.ready || !control.enabled || Capacitor.isNativePlatform() || !("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
    const state = repo.notificationSnapshot(), now = Date.now(), scope = repo.scopeUid() || "guest";
    for (const habit of habitReminderPayload(state, new Date(now))) {
      const at = nextOccurrences(habit.schedule, now - 60_000, 1)[0];
      if (!at || at > now || habit.occurrences.some(item => item.at === at)) continue;
      const key = `segodnya_notification:${scope}:${habit.id}:${at}`;
      const deliver = async () => {
        if (repo.scopeUid() !== (scope === "guest" ? null : scope) || localStorage.getItem(key)) return;
        const registration = await navigator.serviceWorker.ready;
        await registration.showNotification("Сегодня · привычка", { body: habit.title, tag: `${habit.id}:${at}`,
          data: { url: `/?reminder=${encodeURIComponent(habit.id)}` } });
        localStorage.setItem(key, "shown");
      };
      try { if (navigator.locks) await navigator.locks.request(key, deliver); else await deliver(); }
      catch { showStatus("Браузер не смог показать уведомление о привычке."); }
    }
    for (const reminder of state.entities.filter((entity) => entity.kind === "reminder" && !entity.deletedAt && entity.enabled)) {
      const occurrences = state.entities.filter((entity) => entity.kind === "occurrence" && entity.reminderId === reminder.id && !entity.deletedAt);
      let due: number[] = [];
      try {
        due = nextOccurrences(reminder.schedule, now - 60000, 12).filter((at) => at <= now && !occurrences.some((entity) => entity.at === at));
        due.push(...occurrences.filter((entity) => entity.state === "snoozed" && Number(entity.snoozeUntil) <= now && Number(entity.snoozeUntil) > now - 60000).map((entity) => Number(entity.snoozeUntil)));
      } catch { continue; }
      for (const at of due) {
        const deliver = async () => {
          const key = `segodnya_notification:${scope}:${reminder.id}:${at}`;
          if (localStorage.getItem(key)) return;
          const registration = await navigator.serviceWorker.ready;
          const original = occurrences.find(entity => entity.state === "snoozed" && Number(entity.snoozeUntil) === at)?.at || at;
          const params = new URLSearchParams({ reminder: reminder.id, scope, at: String(original) });
          await registration.showNotification("Сегодня · напоминание", { body: reminder.title || "Напоминание", tag: `${reminder.id}:${at}`, data: { reminderId: reminder.id, url: `/?${params}` }, actions: [{ action: "done", title: "Сделано" }, { action: "snooze", title: "Отложить" }] } as NotificationOptions);
          localStorage.setItem(key, "shown");
        };
        try { if (navigator.locks) await navigator.locks.request(`segodnya-reminder:${scope}:${reminder.id}:${at}`, deliver); else await deliver(); }
        catch { showStatus("Браузер не смог показать уведомление. Проверьте разрешение и настройки ОС."); }
      }
    }
  }
  // This is explicitly open-page delivery. Closed-page delivery is handled only by Push API below.
  if (!Capacitor.isNativePlatform()) { setInterval(() => void webTick(), 15000); document.addEventListener("visibilitychange", () => void webTick()); }
  const requestedUrl = new URL(location.href), requestedReminder = requestedUrl.searchParams.get("reminder");
  if (requestedReminder) {
    history.replaceState(history.state, "", requestedUrl.pathname);
    setTimeout(() => handleReminder(requestedUrl, requestedReminder), 500);
  }

  async function enableWebPush(): Promise<string> {
    const config = await configuration(true);
    if (!config.enabled || !config.vapidPublicKey || !config.registrationUrl) return "При открытом сайте уведомления включены. Доставка при закрытом сайте пока не настроена.";
    const endpoint = new URL(config.registrationUrl);
    if (endpoint.protocol !== "https:") throw new Error("Сервис Web Push должен использовать HTTPS");
    const token = await getToken(); if (!token) return "Уведомления при открытом сайте включены. Для Web Push войдите через Google.";
    const padded = config.vapidPublicKey.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "=")), (char) => char.charCodeAt(0));
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage({ type: "SET_PUSH_SCOPE", uid: repo.scopeUid() });
    registration.active?.postMessage({ type: "SET_NOTIFICATION_ENABLED", uid: repo.scopeUid(), enabled: control.enabled });
    const subscription = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    const result = await fetch(endpoint.href, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ subscription: subscription.toJSON(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
    if (!result.ok) throw new Error("Сервер Web Push не подтвердил подписку");
    lastPushPayload = JSON.stringify({ uid: repo.scopeUid(), enabled: control.enabled, payload: nativeReminderPayload(repo.notificationSnapshot(), control.enabled, false) });
    return "Уведомления включены";
  }
  const enable = async () => {
    if (Capacitor.isNativePlatform()) {
      const current = await LocalNotifications.checkPermissions();
      const permissions = current.display === "granted" ? current : await LocalNotifications.requestPermissions();
      if (permissions.display !== "granted") return "Разрешите уведомления в настройках Android";
      let exact = await LocalNotifications.checkExactNotificationSetting();
      if (exact.exact_alarm !== "granted" && confirm("Для точного времени напоминаний разрешите «Будильники и напоминания» в настройках Android. Открыть?")) exact = await LocalNotifications.changeExactNotificationSetting();
      await control.setEnabled(true); await applyGlobalState(true);
      lastPayload = ""; reconcile(); await sequence;
      return nativeStatusMessage(await NativeAlarms.status(), nativeReminderPayload(repo.notificationSnapshot(), true).filter((entry) => (entry as { enabled?: boolean }).enabled).length);
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator)) return "Этот браузер не поддерживает системные уведомления";
    let permission = Notification.permission;
    if (permission !== "granted") permission = await Notification.requestPermission();
    if (permission !== "granted") return "Уведомления заблокированы браузером или ОС. Проверьте разрешение для этого сайта и системные настройки уведомлений.";
    await control.setEnabled(true); await applyGlobalState(true);
    void webTick(); return enableWebPush();
  };
  const disable = async () => {
    await control.setEnabled(false); await applyGlobalState(false);
    return "Уведомления приложения выключены. Настройка синхронизируется с аккаунтом.";
  };
  return { enable, disable, applyGlobalState, get enabled() { return control.enabled; }, get ready() { return control.ready; } };
}
