import { App } from "@capacitor/app";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { APP_VERSION, parseAndroidRelease, type ReleaseInfo as ReleaseManifest } from "../../core/platform/updateService";
export { checkAndroidRelease, releaseManifestSchema, parseAndroidRelease } from "../../core/platform/updateService";
const Updater = registerPlugin<{
  getReleaseManifest(): Promise<unknown>;
  installUpdate(options: { url: string; expectedSha256: string; expectedVersionCode: number; expectedVersionName: string }): Promise<{ permissionRequired: boolean }>;
  cancelDownload(): Promise<void>;
  addListener(event: "downloadProgress", handler: (progress: { downloadedBytes: number }) => void): Promise<PluginListenerHandle>;
}>("AndroidUpdater");

export function setupReleaseUpdates(show: (message: string) => void) {
  let checkingAndroid = false;
  let registration: ServiceWorkerRegistration | null = null, release: ReleaseManifest | null = null, downloading = false, reloadRequested = false;
  const banner = document.createElement("aside"); banner.className = "release-banner"; banner.hidden = true;
  const label = document.createElement("span"), apply = document.createElement("button"), cancel = document.createElement("button");
  label.setAttribute("role", "status");
  apply.type = "button"; apply.textContent = "Обновить"; apply.className = "account-btn";
  cancel.type = "button"; cancel.textContent = "Отменить скачивание"; cancel.className = "account-btn"; cancel.hidden = true;
  cancel.onclick = () => { void Updater.cancelDownload().catch(() => { label.textContent = "Не удалось отменить скачивание"; }); };
  banner.append(label, apply, cancel); document.querySelector(".shell")?.prepend(banner);
  const offer = (message: string) => { label.textContent = message; banner.hidden = false; };
  const editing = () => !!document.querySelector(".task-modal-back.show, #notesView.active #noteEditor:not([hidden])") ||
    (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) && document.activeElement.value.length > 0;
  const settingsStatus = document.getElementById("settingsUpdateStatus");
  async function check(manual = false, inSettings = false) {
    const status = (message: string) => {
      if (inSettings && settingsStatus) settingsStatus.textContent = message;
      else show(message);
    };
    const native = Capacitor.isNativePlatform();
    if (native && (downloading || checkingAndroid)) {
      if (manual) status(downloading ? "Обновление уже скачивается" : "Уже проверяем обновления");
      return;
    }
    if (native) checkingAndroid = true;
    if (inSettings) status("Проверяем обновления…");
    try {
      if (native) {
        const installed = await App.getInfo();
        // Native HTTPS avoids WebView CORS: Hosting's release.json intentionally has no cross-origin policy.
        const next = parseAndroidRelease(Number(installed.build), await Updater.getReleaseManifest());
        if (downloading) return;
        release = next;
        if (release) {
          offer(`Доступна версия ${release.versionName}`);
          if (inSettings) status("Доступно обновление. Кнопка установки появилась вверху.");
        }
        else {
          banner.hidden = true;
          if (manual) status(`Установлена последняя версия ${installed.version}`);
        }
      } else {
        const response = await fetch(`/version.json?check=${Date.now()}`, { cache: "no-store" });
        if (!response.ok) throw new Error("Не удалось проверить версию сайта");
        const published = await response.json() as { versionName?: string; version?: string; versionCode?: number };
        if (Number(published.versionCode) > __APP_BUILD__) { offer(`Доступно обновление ${published.versionName || published.version}`); await registration?.update(); }
        else if (registration?.waiting) offer("Доступно обновление");
        else if (manual) status("Установлена последняя версия");
      }
    } catch (error) {
      if (manual) status(error instanceof Error ? error.message : "Не удалось проверить обновление");
    } finally { if (native) checkingAndroid = false; }
  }
  apply.onclick = async () => {
    if (downloading) return;
    if (Capacitor.isNativePlatform()) {
      if (!release) { await check(true); return; }
      const target = release;
      downloading = true; apply.disabled = true; cancel.hidden = false;
      let handle: PluginListenerHandle | undefined, reportProgress = true;
      try {
        // Progress is optional. Its bridge must not block a verified installation.
        try {
          void Updater.addListener("downloadProgress", ({ downloadedBytes }) => {
            if (reportProgress) label.textContent = `Скачивание ${Math.min(100, Math.round(downloadedBytes * 100 / target.androidApkSize))}%`;
          }).then(async (registered) => {
            if (reportProgress) handle = registered;
            else await registered.remove();
          }).catch(() => { /* Progress is best-effort. */ });
        } catch { /* Installation can continue without percentage updates. */ }
        label.textContent = "Скачиваем и проверяем APK…";
        const result = await Updater.installUpdate({ url: target.androidApkUrl, expectedSha256: target.androidApkSha256, expectedVersionCode: target.versionCode, expectedVersionName: target.versionName });
        label.textContent = result.permissionRequired ? "Разрешите установку из этого источника и нажмите «Обновить» ещё раз" : "Подтвердите обновление в системном окне Android";
      } catch (error) { label.textContent = error instanceof Error ? error.message : "Не удалось установить обновление. Можно повторить попытку."; }
      finally {
        reportProgress = false;
        downloading = false; apply.disabled = false; cancel.hidden = true;
        try { await handle?.remove(); } catch { /* A late listener is inert. */ }
      }
    } else {
      if (editing()) { show("Сначала сохраните или закройте редактируемое поле"); return; }
      reloadRequested = true;
      if (registration?.waiting) registration.waiting.postMessage({ type: "SKIP_WAITING" });
      else { await registration?.update(); location.reload(); }
    }
  };
  const checkButton = document.getElementById("headerVersion");
  if (Capacitor.isNativePlatform()) {
    const settings = document.getElementById("androidUpdateSettings");
    if (settings) settings.hidden = false;
    document.getElementById("settingsVersionCheck")?.addEventListener("click", () => { void check(true, true); });
  }
  if (checkButton) {
    checkButton.textContent = APP_VERSION;
    checkButton.setAttribute("aria-label", `Версия ${APP_VERSION}. Проверить обновление`);
    if (Capacitor.isNativePlatform()) {
      if (!(checkButton instanceof HTMLButtonElement)) { checkButton.setAttribute("role", "button"); checkButton.setAttribute("tabindex", "0"); }
      checkButton.setAttribute("title", "Проверить обновление");
      checkButton.classList.add("version-update-action"); checkButton.onclick = () => { void check(true); };
      if (!(checkButton instanceof HTMLButtonElement)) checkButton.onkeydown = (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void check(true); } };
    } else {
      checkButton.onclick = () => { void check(true); };
    }
  }
  if ("serviceWorker" in navigator && !Capacitor.isNativePlatform()) {
    const register = async () => {
      try {
        registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
        if (registration.waiting) offer("Доступно обновление");
        registration.addEventListener("updatefound", () => {
          const worker = registration?.installing;
          worker?.addEventListener("statechange", () => { if (worker.state === "installed" && navigator.serviceWorker.controller) offer("Доступно обновление"); });
        });
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          if (reloadRequested && !editing()) location.reload();
          else if (reloadRequested) { reloadRequested = false; offer("Обновление готово. Сохраните текст и нажмите «Обновить»"); }
        });
      } catch { if (checkButton) checkButton.title = "Service Worker недоступен; проверка версии остаётся доступной"; }
    };
    if (document.readyState === "complete") void register(); else window.addEventListener("load", () => void register(), { once: true });
  }
  setTimeout(() => void check(false), 3000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void check(false); });
}
