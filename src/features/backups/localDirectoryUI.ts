import { createVerifiedBackup } from "./backupFormat";
import { backupDirectory, openBackupDirectory, writeDirectoryBackup } from "./localDirectory";
import type { BackupBridge } from "./ui";

export function mountDirectoryBackup(parent: HTMLElement, bridge: BackupBridge): { refresh(): Promise<void>; dispose(): void } {
  const panel = document.createElement("section");
  panel.className = "drive-backup-content";
  panel.innerHTML = `
    <h3>На устройстве</h3>
    <p data-folder>Папка не выбрана</p>
    <button type="button" class="account-btn" data-pick>Выбрать папку</button>
    <button type="button" class="account-btn" data-save>Создать файл сейчас</button>
    <label><input type="checkbox" data-auto> Автоматическое сохранение</label>
    <label>Интервал <select data-hours><option value="6">6 часов</option><option value="12">12 часов</option><option value="24">24 часа</option></select></label>
    <label>Количество копий <input type="number" min="1" max="100" value="8" data-limit></label>
    <p data-status role="status"></p>`;
  parent.prepend(panel);
  const folder = panel.querySelector<HTMLElement>("[data-folder]")!;
  const status = panel.querySelector<HTMLElement>("[data-status]")!;
  const auto = panel.querySelector<HTMLInputElement>("[data-auto]")!;
  const hours = panel.querySelector<HTMLSelectElement>("[data-hours]")!;
  const limit = panel.querySelector<HTMLInputElement>("[data-limit]")!;
  const pick = panel.querySelector<HTMLButtonElement>("[data-pick]")!;
  const save = panel.querySelector<HTMLButtonElement>("[data-save]")!;
  let busy = false;
  const key = (uid: string) => "segodnya-local-backup:" + uid;
  function preferences(uid: string) {
    try { return { automatic: false, hours: "6", limit: "8", lastCheck: 0, ...JSON.parse(localStorage.getItem(key(uid)) || "{}") }; }
    catch { return { automatic: false, hours: "6", limit: "8", lastCheck: 0 }; }
  }
  function configure() {
    const user = bridge.getUser();
    if (!user) return;
    localStorage.setItem(key(user.uid), JSON.stringify({ ...preferences(user.uid), automatic: auto.checked, hours: hours.value, limit: limit.value }));
  }
  auto.onchange = configure; hours.onchange = configure; limit.onchange = configure;
  async function refresh() {
    const uid = bridge.getUser()?.uid;
    const settings = uid ? preferences(uid) : null;
    auto.checked = settings?.automatic === true; hours.value = settings?.hours ?? "6"; limit.value = settings?.limit ?? "8";
    const directory = uid ? await backupDirectory(uid).catch(() => undefined) : undefined;
    if (uid === bridge.getUser()?.uid || (!uid && !bridge.getUser())) folder.textContent = directory?.name || "Папка не выбрана";
  }
  pick.onclick = async () => {
    const uid = bridge.getUser()?.uid;
    if (!uid) { status.textContent = "Войдите в приложение, чтобы сохранить подтверждённый снимок."; return; }
    try {
      const directory = await openBackupDirectory();
      if (bridge.getUser()?.uid !== uid) return;
      await backupDirectory(uid, directory);
      await refresh();
      status.textContent = "Папка выбрана";
    } catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) report(error); }
  };
  function report(error: unknown) {
    status.textContent = error instanceof DOMException && error.name === "NotFoundError"
      ? "Папка или файл недоступны. Выберите папку снова или используйте папку с более коротким путём."
      : error instanceof Error ? error.message : "Не удалось сохранить архив.";
  }
  async function run(manual: boolean) {
    const user = bridge.getUser();
    if (!user) { if (manual) status.textContent = "Сначала войдите в приложение."; return; }
    const settings = preferences(user.uid);
    if (busy || (!manual && (!settings.automatic || Date.now() - settings.lastCheck < Number(settings.hours) * 3600000))) return;
    const assertOwner = () => { if (bridge.getUser()?.uid !== user.uid) throw new Error("Аккаунт изменился."); };
    busy = true;
    try {
      const directory = await backupDirectory(user.uid);
      if (!directory && !manual) return;
      const snapshot = await bridge.readSnapshot(user);
      assertOwner();
      if (!directory) {
        const archive = await createVerifiedBackup(snapshot);
        const url = URL.createObjectURL(new Blob([archive.json], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url; link.download = "segodnya-backup-" + Date.now() + ".json";
        link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        status.textContent = "Архив передан браузеру для скачивания.";
        return;
      }
      const result = await writeDirectoryBackup({ directory, snapshot, profile: user.uid, maxCopies: Number(settings.limit), assertOwner });
      assertOwner();
      localStorage.setItem(key(user.uid), JSON.stringify({ ...preferences(user.uid), lastCheck: Date.now() }));
      status.textContent = `Проверенная копия: ${new Date(result.date).toLocaleString("ru-RU")} · файлов: ${result.count}`;
    } catch (error) { report(error); }
    finally { busy = false; }
  }
  save.onclick = () => { void run(true); };
  const onSync = () => { void run(false); };
  const onFocus = () => { void refresh(); onSync(); };
  window.addEventListener("segodnya-sync-success", onSync);
  window.addEventListener("focus", onFocus);
  const timer = setInterval(onSync, 15 * 60_000);
  void refresh();
  return { refresh, dispose() {
    clearInterval(timer);
    window.removeEventListener("segodnya-sync-success", onSync);
    window.removeEventListener("focus", onFocus);
    panel.remove();
  } };
}
