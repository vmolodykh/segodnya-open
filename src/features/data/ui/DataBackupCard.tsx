import { useState } from "react";
import { Download, RotateCcw, Upload } from "lucide-react";
import { localDataService, type BackupPreview } from "../../../core/database/localDataService";

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dateLabel(value: string | null): string {
  if (!value) return "дата не указана";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("ru-RU");
}

export function DataBackupCard() {
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [pendingName, setPendingName] = useState("");
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);

  const downloadBackup = async (prefix = "segodnya-backup") => {
    const backup = await localDataService.exportBackup();
    downloadText(`${prefix}-${new Date().toISOString().slice(0, 10)}.json`, backup);
  };

  const chooseBackup = async (file?: File) => {
    setPendingText(null);
    setPreview(null);
    setPendingName("");
    setMessage("");
    if (!file) return;
    try {
      const text = await file.text();
      const nextPreview = localDataService.inspectBackup(text);
      setPendingText(text);
      setPendingName(file.name);
      setPreview(nextPreview);
    } catch (error) {
      setMessage(`Не удалось открыть копию: ${error instanceof Error ? error.message : "ошибка файла"}`);
    }
  };

  const restore = async () => {
    if (!pendingText || !preview) return;
    const detail = `${preview.records} записей, схема ${preview.schemaVersion}`;
    if (!window.confirm(`Восстановить «${pendingName}» (${detail})? Текущие данные будут заменены. Перед заменой приложение скачает страховочную копию.`)) return;
    setWorking(true);
    setMessage("");
    try {
      await downloadBackup("segodnya-backup-before-restore");
      const result = await localDataService.restoreBackup(pendingText);
      setMessage(`Копия восстановлена: ${result.records} записей. Если аккаунт подключён, синхронизация продолжится с восстановленными локальными данными.`);
      setPendingText(null);
      setPendingName("");
      setPreview(null);
    } catch (error) {
      setMessage(`Не удалось восстановить копию: ${error instanceof Error ? error.message : "ошибка файла"}. Исходная локальная база сохранена.`);
    } finally {
      setWorking(false);
    }
  };

  return <section className="settings-card">
    <h2>Данные и резервные копии</h2>
    <p>Экспорт создаёт переносимый JSON-снимок без привязки к Google-аккаунту и конкретному устройству. Перед восстановлением файл полностью проверяется.</p>
    <div className="focus-actions">
      <button className="secondary-button" disabled={working} onClick={() => void downloadBackup()}><Download size={16} /> Скачать резервную копию</button>
      <label className="secondary-button"><Upload size={16} /> Выбрать копию<input hidden type="file" accept="application/json,.json" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void chooseBackup(file); }} /></label>
    </div>
    {preview && <div className="migration-preview" aria-live="polite">
      <strong>Проверенная копия · {pendingName}</strong>
      <p>{preview.records} записей · схема {preview.schemaVersion} · экспорт {dateLabel(preview.exportedAt)}</p>
      <p>{preview.counts.tasks} дел · {preview.counts.habits} привычек · {preview.counts.habitEntries} отметок · {preview.counts.focusSessions} Focus-сессий · {preview.counts.projects} проектов · {preview.counts.goals} целей</p>
      {preview.legacyBaseline && <p>Это ранняя копия «Сегодня». Недостающие новые разделы будут восстановлены пустыми, текущие локальные настройки сохранятся.</p>}
      <div className="focus-actions">
        <button className="primary-button" disabled={working} onClick={() => void restore()}><RotateCcw size={16} /> {working ? "Восстанавливаем…" : "Восстановить выбранную копию"}</button>
        <button className="secondary-button" disabled={working} onClick={() => { setPendingText(null); setPendingName(""); setPreview(null); setMessage("Восстановление отменено. Данные не изменены."); }}>Отмена</button>
      </div>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
