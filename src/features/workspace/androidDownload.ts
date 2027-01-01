import { Capacitor } from "@capacitor/core";
import { releaseManifestSchema, type ReleaseInfo } from "../../core/platform/updateService";
import "./androidDownload.css";

const manifestError = "Не удалось проверить актуальную версию. Повторите попытку позже.";
const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;

function create<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = className;
  return el;
}

function installGuide() {
  const details = create("details", "", "android-install-guide");
  const steps = create("ol");
  for (const text of [
    "Скачайте приложение и откройте файл APK.",
    "Если Android запросит разрешение, разрешите установку для браузера или файлового менеджера, из которого открыли файл.",
    "Подтвердите установку. Откройте «Сегодня» и войдите через Google, если хотите синхронизировать данные.",
    "После установки при необходимости отключите разрешение для использованного источника.",
  ]) steps.append(create("li", text));
  details.append(create("summary", "Как установить приложение?"), steps,
    create("p", "Названия пунктов зависят от модели смартфона и версии Android. Обновления можно проверять в самом приложении."));
  return details;
}

async function fetchRelease() {
  const response = await fetch("/release.json?check=" + crypto.randomUUID(), {
    cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(manifestError);
  return releaseManifestSchema.parse(await response.json());
}

async function checkApk(release: ReleaseInfo) {
  const response = await fetch(release.androidApkUrl, {
    method: "HEAD", cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  const length = response.headers.get("Content-Length");
  if (!response.ok || length !== null && Number(length) !== release.androidApkSize) throw new Error("APK unavailable");
}

export function mountAndroidDownload(host: Element, options: { qr?: boolean; label?: string } = {}) {
  const block = create("div", "", "android-download");
  const status = create("p", "", "android-download-status");
  status.setAttribute("role", "status");
  host.append(block);
  block.append(status);
  if (ios()) {
    status.textContent = "APK предназначен для Android. На iPhone и iPad доступна веб-версия.";
    return { refresh: async () => {} };
  }

  const download = create("button", options.label ?? "Скачать APK", "account-btn primary-account android-download-button");
  const retry = create("button", "Проверить снова", "account-btn android-download-retry");
  download.type = retry.type = "button";
  download.disabled = true;
  retry.hidden = true;
  const actions = create("div", "", "android-download-actions");
  actions.append(download, retry);
  block.append(actions, installGuide());

  let checking = false;
  function showRelease(release: ReleaseInfo) {
    const detail = ["Версия " + release.versionName, new Intl.NumberFormat("ru", { maximumFractionDigits: 1 }).format(release.androidApkSize / 1024 ** 2) + " МБ"];
    if (release.releasedAt) detail.push(new Intl.DateTimeFormat("ru", { dateStyle: "medium" }).format(new Date(release.releasedAt)));
    status.textContent = detail.join(" · ");
  }
  async function run(save = false) {
    if (checking) return;
    checking = true;
    download.disabled = retry.disabled = true;
    retry.hidden = true;
    status.textContent = "Проверяем актуальную версию…";
    let release: ReleaseInfo | null = null;
    try {
      release = await fetchRelease();
      if (save) await checkApk(release);
      showRelease(release);
      download.disabled = false;
      if (save) {
        const link = create("a");
        link.href = release.androidApkUrl;
        link.referrerPolicy = "no-referrer";
        document.body.append(link);
        link.click();
        link.remove();
      }
    } catch {
      status.textContent = release ? "Файл APK сейчас недоступен. Повторите попытку позже." : manifestError;
      retry.hidden = false;
    } finally {
      checking = retry.disabled = false;
    }
  }
  download.onclick = () => { void run(true); };
  retry.onclick = () => { void run(); };
  return { refresh: () => run() };
}

export function setupWebAndroidDownload() {
  if (Capacitor.isNativePlatform()) return () => {};
  const guest = create("section", "", "web-download-welcome");
  guest.hidden = true;
  const login = create("button", "Войти через Google", "account-btn");
  login.type = "button";
  login.onclick = () => document.getElementById("accountAction")?.click();
  const guestAndroid = create("details", "", "guest-android-details");
  guestAndroid.append(create("summary", "Приложение для Android"));
  guest.append(login, guestAndroid);
  const guestDownload = mountAndroidDownload(guestAndroid);
  document.getElementById("todayView")?.append(guest);

  const settings = create("details", "", "settings-accordion");
  const body = create("div", "", "settings-group");
  body.append(create("h3", "Сегодня для Android"));
  const settingsDownload = mountAndroidDownload(body, { qr: true });
  settings.append(create("summary", "Мобильное приложение"), body);
  document.getElementById("settingsView")?.append(settings);
  settings.addEventListener("toggle", () => { if (settings.open) void settingsDownload.refresh(); });
  return (signedIn: boolean) => {
    const wasHidden = guest.hidden;
    guest.hidden = signedIn;
    if (wasHidden && !signedIn) void guestDownload.refresh();
  };
}
