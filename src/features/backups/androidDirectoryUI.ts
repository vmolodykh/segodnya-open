import { registerPlugin } from "@capacitor/core";
import type { BackupBridge } from "./ui";

type DirectoryStatus = { location?: string; available?: boolean; automatic?: boolean; hours?: number; limit?: number; status?: string };
const native = registerPlugin<{
  status(options: { uid: string }): Promise<DirectoryStatus>;
  choose(options: { uid: string }): Promise<DirectoryStatus>;
  configure(options: { uid: string; automatic: boolean; hours: number; limit: number }): Promise<DirectoryStatus>;
  run(options: { uid: string }): Promise<void>;
  open(options: { uid: string }): Promise<void>;
}>("BackupDirectory");

export function mountAndroidDirectoryBackup(parent: HTMLElement, bridge: BackupBridge): () => void {
  const panel = document.createElement("section");
  panel.className = "drive-backup-content";
  panel.innerHTML = '<h3>На устройстве</h3><p data-location></p><button type="button" class="account-btn" data-choose>Выбрать папку</button><button type="button" class="account-btn" data-open>Открыть папку</button><button type="button" class="account-btn" data-run>Создать файл сейчас</button><label><input type="checkbox" data-auto> Автоматическое сохранение</label><label>Интервал <select><option value="6">6 часов</option><option value="12">12 часов</option><option value="24">24 часа</option></select></label><label>Количество копий <input type="number" min="1" max="100" value="8" data-limit></label><p role="status"></p>';
  parent.prepend(panel);
  const location = panel.querySelector<HTMLElement>("[data-location]")!;
  const status = panel.querySelector<HTMLElement>("[role=status]")!;
  const choose = panel.querySelector<HTMLButtonElement>("[data-choose]")!;
  const open = panel.querySelector<HTMLButtonElement>("[data-open]")!;
  const run = panel.querySelector<HTMLButtonElement>("[data-run]")!;
  const auto = panel.querySelector<HTMLInputElement>("input")!;
  const hours = panel.querySelector<HTMLSelectElement>("select")!;
  const limit = panel.querySelector<HTMLInputElement>("[data-limit]")!;

  function render(result: DirectoryStatus) {
    location.textContent = result.location || "Папка не выбрана";
    status.textContent = result.location && !result.available ? "Доступ к папке отозван. Выберите её снова." : result.status || "";
    choose.textContent = result.location ? "Изменить папку" : "Выбрать папку";
    run.disabled = open.disabled = auto.disabled = hours.disabled = limit.disabled = !result.available;
    auto.checked = result.automatic === true;
    hours.value = String(result.hours || 6);
    if (document.activeElement !== limit) limit.value = String(result.limit || 8);
  }
  async function refresh() {
    const uid = bridge.getUser()?.uid;
    const result = uid ? await native.status({ uid }) : {};
    if (uid === bridge.getUser()?.uid) render(result);
  }
  const onError = (error: unknown) => { status.textContent = error instanceof Error ? error.message : "Не удалось выполнить операцию."; };
  const onRefresh = () => { void refresh().catch(onError); };
  choose.onclick = async () => {
    const uid = bridge.getUser()?.uid;
    if (!uid) { status.textContent = "Сначала войдите в приложение."; return; }
    try {
      const result = await native.choose({ uid });
      if (!result?.location) return;
      render(result);
      window.dispatchEvent(new Event("segodnya-local-backup-preferences"));
    } catch (error) { onError(error); }
  };
  const configure = async () => {
    const uid = bridge.getUser()?.uid;
    if (!uid) return;
    try {
      render(await native.configure({ uid, automatic: auto.checked, hours: Number(hours.value), limit: Number(limit.value) }));
      window.dispatchEvent(new Event("segodnya-local-backup-preferences"));
    } catch (error) { onError(error); }
  };
  auto.onchange = configure;
  hours.onchange = configure;
  limit.onchange = configure;
  run.onclick = async () => {
    const uid = bridge.getUser()?.uid;
    if (!uid) return;
    try {
      await native.run({ uid });
      status.textContent = "Запрос на резервное копирование поставлен в очередь.";
    } catch (error) { onError(error); }
  };
  open.onclick = async () => {
    const uid = bridge.getUser()?.uid;
    if (uid) try { await native.open({ uid }); } catch (error) { onError(error); }
  };
  window.addEventListener("focus", onRefresh);
  window.addEventListener("segodnya-backup-account-confirmed", onRefresh);
  const timer = setInterval(() => { if (panel.getBoundingClientRect().width) onRefresh(); }, 5000);
  onRefresh();
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", onRefresh);
    window.removeEventListener("segodnya-backup-account-confirmed", onRefresh);
    panel.remove();
  };
}
