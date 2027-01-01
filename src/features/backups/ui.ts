import type { Auth, User } from "firebase/auth";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { onAuthStateChanged } from "firebase/auth";
import type { BackupPayload } from "./backupFormat";
import { backupContentHash, DriveBackupService, type CloudBackupSnapshot } from "./service";
import { DriveAuthorization } from "./driveAuth";
import { isVerifiedBackupOverdue } from "./retention";
import { mountAndroidDirectoryBackup } from "./androidDirectoryUI";
import { mountDirectoryBackup } from "./localDirectoryUI";
import "./backup.css";

export type BackupBridge = {
  getUser(): User | null;
  readSnapshot(user: User): Promise<CloudBackupSnapshot>;
  mergeArchive(json: string): Promise<void>;
};

function element<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`Backup UI element missing: ${selector}`);
  return node;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "Ещё нет проверенной копии";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? `Последняя проверенная копия: ${date.toLocaleString("ru-RU")}` : "Последняя проверенная копия: дата недоступна";
}

function countsLabel(counts: Record<string, number> | undefined): string {
  if (!counts) return "Состав будет проверен при открытии";
  return `${counts.tasks || 0} дел · ${counts.notes || 0} заметок · ${counts.reminders || 0} напоминаний · ${counts.calendarEvents || 0} событий`;
}

export function setupBackupUI(auth: Auth, bridge: BackupBridge, authorization = new DriveAuthorization()): { dispose(): void } {
  const settings = document.getElementById("settingsView");
  if (!settings) return { dispose() {} };
  let panel = document.getElementById("driveBackupPanel");
  if (!panel) {
    panel = document.createElement("section");
    panel.id = "driveBackupPanel";
    panel.className = "drive-backup-panel";
    panel.innerHTML = `
      <div class="settings-section-title">Резервные копии</div>
      <div class="drive-backup-content">
        <p class="drive-backup-status" id="driveBackupStatus" role="status">Проверяем состояние Google Диска…</p>
        <p class="drive-backup-last" id="driveBackupLast"></p>
        <p class="drive-backup-schedule">Автокопия проверяется при запуске, возвращении в приложение и синхронизации. Если приложение закрыто, фоновый запуск не гарантируется.</p>
        <p class="drive-backup-error" id="driveBackupError" role="alert" hidden></p>
        <div class="drive-backup-actions">
          <button class="account-btn primary-account" id="connectDriveBackup" type="button">Подключить Google Диск</button>
          <button class="account-btn" id="createDriveBackup" type="button" hidden>Создать копию сейчас</button>
          <button class="account-btn" id="refreshDriveBackups" type="button" hidden>Обновить список</button>
          <button class="account-btn" id="resumeBackupCleanup" type="button" hidden>Возобновить очистку истории</button>
          <button class="account-btn" id="reconnectDriveBackup" type="button" hidden>Переподключить Google Диск</button>
          <button class="account-btn" id="disconnectDriveBackup" type="button" hidden>Отключить на этом устройстве</button>
        </div>
        <label class="drive-backup-auto" id="driveBackupAutoWrap" hidden><input id="driveBackupAuto" type="checkbox"> Автоматические копии</label>
        <div class="drive-backup-history" id="driveBackupHistory" aria-live="polite"></div>
        <section class="drive-backup-detail" id="driveBackupDetail" hidden>
          <h3 id="driveBackupDetailTitle"></h3>
          <p id="driveBackupDetailSummary"></p>
          <ul id="driveBackupWarnings" hidden></ul>
          <div class="drive-backup-actions">
            <button class="account-btn" id="mergeDriveBackup" type="button" hidden>Объединить данные</button>
            <button class="account-btn" id="restoreDriveBackup" type="button" disabled title="Точное восстановление пока небезопасно при старых или офлайн-клиентах">Восстановить состояние</button>
          </div>
          <p class="drive-backup-limitation">Точное восстановление пока отключено: старое или долго офлайн устройство может отправить устаревшие изменения. Архив не будет выдан за точный откат.</p>
        </section>
      </div>`;
    settings.append(panel);
  }

  const status = element<HTMLElement>(panel, "#driveBackupStatus");
  const last = element<HTMLElement>(panel, "#driveBackupLast");
  const error = element<HTMLElement>(panel, "#driveBackupError");
  const connect = element<HTMLButtonElement>(panel, "#connectDriveBackup");
  const create = element<HTMLButtonElement>(panel, "#createDriveBackup");
  const refresh = element<HTMLButtonElement>(panel, "#refreshDriveBackups");
  const resumeCleanup = element<HTMLButtonElement>(panel, "#resumeBackupCleanup");
  const reconnect = element<HTMLButtonElement>(panel, "#reconnectDriveBackup");
  const disconnect = element<HTMLButtonElement>(panel, "#disconnectDriveBackup");
  const autoWrap = element<HTMLElement>(panel, "#driveBackupAutoWrap");
  const auto = element<HTMLInputElement>(panel, "#driveBackupAuto");
  const history = element<HTMLElement>(panel, "#driveBackupHistory");
  const detail = element<HTMLElement>(panel, "#driveBackupDetail");
  const detailTitle = element<HTMLElement>(panel, "#driveBackupDetailTitle");
  const detailSummary = element<HTMLElement>(panel, "#driveBackupDetailSummary");
  const warnings = element<HTMLUListElement>(panel, "#driveBackupWarnings");
  const merge = element<HTMLButtonElement>(panel, "#mergeDriveBackup");
  let selectedJson = "";
  let selectedPayload: BackupPayload | null = null;

  const androidDirectory = Capacitor.getPlatform() === "android";
  const webDirectory = androidDirectory ? undefined : mountDirectoryBackup(panel, bridge);
  const disposeDirectory = androidDirectory ? mountAndroidDirectoryBackup(panel, bridge) : webDirectory?.dispose;
  function group(title: string, content: HTMLElement, source?: HTMLElement, warning?: HTMLElement) {
    const disclosure = document.createElement("details");
    disclosure.className = "settings-accordion";
    const summary = document.createElement("summary");
    summary.append(title);
    const label = document.createElement("span");
    label.className = "settings-summary-status";
    summary.append(label);
    content.before(disclosure);
    disclosure.append(summary, content);
    if (!source) return undefined;
    const refresh = () => {
      const message = warning && !warning.hidden ? warning.textContent : "";
      const status = message || source.textContent || "";
      label.textContent = status.length > 66 ? status.slice(0, 63).trimEnd() + "…" : status;
      label.dataset.warning = String(!!message);
    };
    const observer = new MutationObserver(refresh);
    observer.observe(source, { childList: true, subtree: true, characterData: true });
    if (warning) observer.observe(warning, { attributes: true, childList: true, subtree: true, characterData: true });
    refresh();
    return observer;
  }
  const localPanel = panel.querySelector<HTMLElement>(":scope > section");
  if (localPanel) panel.before(localPanel);
  const localObserver = localPanel ? group("Копии на устройстве", localPanel,
    localPanel.querySelector<HTMLElement>('[role="status"]') ?? undefined) : undefined;
  panel.querySelector(".settings-section-title")?.remove();
  const driveObserver = group("Копии Google Диска", panel, element(panel, "#driveBackupStatus"), element(panel, "#driveBackupError"));
  const historyControl = document.createElement("details");
  historyControl.className = "settings-details";
  const historyHeading = document.createElement("summary");
  historyHeading.textContent = "История копий";
  history.before(historyControl);
  historyControl.append(historyHeading, history);
  const manager = new DriveBackupService(bridge.getUser, bridge.readSnapshot, authorization);
  let warningInFlight = false;
  const notifyOverdue = async (uid: string | null, date: string | null) => {
    if (!uid || !date || warningInFlight || !Capacitor.isNativePlatform()) return;
    warningInFlight = true;
    try {
      const key = `segodnya_backup_overdue:${uid}`;
      if (localStorage.getItem(key) === date) return;
      if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
      const state = manager.state;
      if (state.userUid !== uid || state.lastVerifiedAt !== date || !isVerifiedBackupOverdue(state.automatic, date)) return;
      await LocalNotifications.schedule({ notifications: [{
        id: 1_430_013_048,
        title: "Сегодня · проверьте резервную копию",
        body: "Последняя проверенная копия старше 48 часов. Откройте раздел резервных копий.",
      }] });
      localStorage.setItem(key, date);
    } catch { /* the in-app warning remains available */ }
    finally { warningInFlight = false; }
  };
  const render = () => {
    const state = manager.state;
    const signedIn = !!state.userUid;
    const activity = {
      ready: "Google Диск подключён · автоматические копии включены",
      offline: "Ожидаем подключения к интернету",
      retry: "Ожидаем следующей попытки",
      consent: "Требуется подтверждение доступа к Google Диску",
      error: "Не удалось завершить резервирование",
    }[state.automaticStatus];
    status.textContent = !signedIn ? "Войдите через Google, чтобы хранить копии в личном Диске." : state.connected ?
      (state.busy ? "Проверяем резервные копии…" : state.automatic ? activity : "Google Диск подключён · автоматические копии выключены") :
      "Резервные копии сохраняются только в вашем Google Диске после отдельного согласия.";
    status.dataset.state = state.error ? "error" : state.busy ? "busy" : state.connected ? "ok" : "idle";
    last.textContent = formatDate(state.lastVerifiedAt);
    const overdue = isVerifiedBackupOverdue(state.automatic, state.lastVerifiedAt);
    if (overdue) void notifyOverdue(state.userUid, state.lastVerifiedAt);
    const message = [overdue ? "Последняя проверенная копия старше 48 часов." : "", state.error].filter(Boolean).join(" ");
    error.hidden = !message; error.textContent = message;
    connect.hidden = state.connected; connect.disabled = !signedIn || state.busy;
    create.hidden = !state.connected; create.disabled = state.busy;
    refresh.hidden = !state.connected; refresh.disabled = state.busy;
    disconnect.hidden = !state.connected; disconnect.disabled = state.busy;
    resumeCleanup.hidden = !state.connected || !state.retentionPaused; resumeCleanup.disabled = state.busy;
    reconnect.hidden = !state.connected; reconnect.disabled = state.busy;
    autoWrap.hidden = !state.connected; auto.checked = state.automatic; auto.disabled = state.busy;
    history.replaceChildren();
    if (state.connected && state.copies.length === 0 && !state.busy && !state.error) {
      const empty = document.createElement("p"); empty.className = "drive-backup-empty"; empty.textContent = "Архивов пока нет."; history.append(empty);
    }
    for (const copy of state.copies.slice(0, 40)) {
      const row = document.createElement("article"); row.className = "drive-backup-row";
      const info = document.createElement("div");
      const title = document.createElement("b"); title.textContent = `${new Date(copy.createdAt).toLocaleString("ru-RU")}${copy.verified ? "" : " · не проверена"}`;
      const summary = document.createElement("span"); summary.textContent = countsLabel(copy.counts as Record<string, number> | undefined);
      info.append(title, summary);
      const open = document.createElement("button"); open.type = "button"; open.className = "account-btn"; open.textContent = "Проверить"; open.setAttribute("aria-label", `Проверить копию от ${title.textContent}`);
      open.addEventListener("click", () => { void inspectCopy(copy.id, copy.createdAt); });
      row.append(info, open); history.append(row);
    }
  };

  const inspectCopy = async (id: string, createdAt: string) => {
    detail.hidden = true; selectedJson = ""; selectedPayload = null;
    try {
      const archive = await manager.downloadAndVerify(id);
      if (import.meta.env.MODE === "android-backup-test") {
        window.dispatchEvent(new CustomEvent("segodnya-qa-archive-verified", { detail: {
          contentHash: await backupContentHash(archive.payload),
          integrity: archive.payload.integrity?.sha256,
          id: archive.payload.backup?.id,
          revisions: archive.payload.backup?.revisions,
          exportedAt: archive.payload.exportedAt,
        } }));
      }
      selectedJson = JSON.stringify(archive.payload);
      selectedPayload = archive.payload;
      detailTitle.textContent = `Копия от ${new Date(createdAt).toLocaleString("ru-RU")}`;
      detailSummary.textContent = countsLabel(archive.counts as unknown as Record<string, number>);
      warnings.replaceChildren();
      for (const warning of archive.warnings) { const item = document.createElement("li"); item.textContent = warning; warnings.append(item); }
      warnings.hidden = archive.warnings.length === 0;
      merge.hidden = false;
      detail.hidden = false;
      error.hidden = true;
    } catch (reason) {
      error.hidden = false; error.textContent = reason instanceof Error ? reason.message : "Не удалось проверить архив.";
      detail.hidden = true;
    }
  };

  const unsubscribe = onAuthStateChanged(auth, (user) => {
    void webDirectory?.refresh();
    selectedJson = ""; selectedPayload = null; detail.hidden = true;
    void manager.setUser(user).then(() => { render(); if (user && manager.state.connected) void manager.refreshHistory().then(render); });
  });
  const handleState = () => render();
  manager.addEventListener("change", handleState);
  connect.addEventListener("click", () => { void manager.connectDrive().then(() => manager.refreshHistory()).catch(render); });
  create.addEventListener("click", () => { void manager.createNow().catch(render); });
  refresh.addEventListener("click", () => { void manager.refreshHistory(); });
  resumeCleanup.addEventListener("click", () => {
    if (!confirm("Проверить каждую копию в Google Диске и возобновить очистку старых архивов? Если хотя бы один файл повреждён, очистка останется выключенной.")) return;
    void manager.resumeRetentionAfterReview();
  });
  reconnect.addEventListener("click", () => { void manager.reconnectDrive().catch(render); });
  disconnect.addEventListener("click", () => {
    if (!confirm("Отключить автоматические копии на этом устройстве? Уже сохранённые файлы останутся в Google Диске.")) return;
    void manager.disconnectDrive();
  });
  auto.addEventListener("change", () => { void manager.setAutomatic(auto.checked).catch(render); });
  merge.addEventListener("click", () => {
    if (!selectedPayload || !selectedJson) return;
    const summary = countsLabel(selectedPayload.backup?.counts as unknown as Record<string, number> | undefined);
    if (!confirm(`Объединить выбранную копию с текущими данными? Текущие записи сохранятся, задачи и заметки будут объединены. ${summary}`)) return;
    void bridge.mergeArchive(selectedJson).then(() => { detail.hidden = true; selectedJson = ""; selectedPayload = null; }).catch((reason) => {
      error.hidden = false; error.textContent = reason instanceof Error ? reason.message : "Не удалось объединить архив.";
    });
  });

  let lastTrigger = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const automaticCheck = (kind: "resume" | "sync" | "online") => {
    if (document.visibilityState === "hidden" || !manager.state.automatic) return;
    const now = Date.now();
    const wait = kind === "online" ? 0 : Math.max(0, 120_000 - (now - lastTrigger));
    clearTimeout(retryTimer);
    if (wait || manager.state.busy) {
      retryTimer = setTimeout(() => automaticCheck(kind), Math.max(wait, 2000));
      return;
    }
    lastTrigger = now;
    void manager.maybeBackup(kind);
  };
  const onVisible = () => { if (document.visibilityState === "visible") automaticCheck("resume"); };
  const onOnline = () => automaticCheck("online");
  const onSynced = () => automaticCheck("sync");
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
  window.addEventListener("online", onOnline);
  window.addEventListener("segodnya-sync-success", onSynced);
  const periodicCheck = setInterval(() => { if (document.visibilityState === "visible") { render(); onVisible(); } }, 15 * 60_000);
  render();
  return { dispose() {
    localObserver?.disconnect(); driveObserver?.disconnect(); disposeDirectory?.(); unsubscribe(); manager.removeEventListener("change", handleState);
    document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible);
    window.removeEventListener("online", onOnline); window.removeEventListener("segodnya-sync-success", onSynced);
    manager.cancelPendingRetry(); clearTimeout(retryTimer); clearInterval(periodicCheck);
  } };
}
