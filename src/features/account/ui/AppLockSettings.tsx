import { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Fingerprint, LockKeyhole, ShieldCheck } from "lucide-react";
import { appLock, type AppLockMethod } from "../../../core/platform/appLock";

function PatternEntry({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <fieldset className="pattern-entry"><legend>{label}</legend><div className="pattern-grid">{Array.from({ length: 9 }, (_, index) => {
    const dot = String(index + 1);
    const selected = value.split("").includes(dot);
    return <button key={dot} type="button" aria-label={`Точка ${dot}${selected ? ", выбрана" : ""}`} aria-pressed={selected} className={selected ? "selected" : ""} onClick={() => onChange(value.includes(dot) ? value : `${value}${dot}`)}>{dot}</button>;
  })}</div><button className="text-button" type="button" onClick={() => onChange("")}>Очистить ключ</button></fieldset>;
}

export function AppLockSettings() {
  const [method, setMethod] = useState<AppLockMethod>("password");
  const [secret, setSecret] = useState("");
  const [confirmSecret, setConfirmSecret] = useState("");
  const [pattern, setPattern] = useState("");
  const [confirmPattern, setConfirmPattern] = useState("");
  const [config, setConfig] = useState(() => appLock.getConfig());
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setError(""); setMessage(""); setBusy(true);
    try {
      if (method === "biometric") await appLock.registerBiometric();
      else {
        const value = method === "pattern" ? pattern : secret;
        if (method === "password" && value.length < 6) throw new Error("Пароль должен содержать не менее 6 символов.");
        if (method === "pattern" && new Set(value).size < 4) throw new Error("Соедини не менее четырёх разных точек.");
        if (value !== (method === "pattern" ? confirmPattern : confirmSecret)) throw new Error("Повторный ввод не совпадает.");
        await appLock.saveSecret(method, value);
      }
      setConfig(appLock.getConfig()); setMessage("Блокировка включена на этом устройстве.");
      setSecret(""); setConfirmSecret(""); setPattern(""); setConfirmPattern("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось включить блокировку."); }
    finally { setBusy(false); }
  };
  return <section className="settings-card app-lock-settings">
    <h2><LockKeyhole size={18} /> Блокировка приложения</h2>
    <p>Защита действует только на этом устройстве. При возвращении в приложение потребуется разблокировка.</p>
    <label>Способ разблокировки<select value={method} onChange={(event) => setMethod(event.target.value as AppLockMethod)}><option value="password">Пароль</option><option value="pattern">Графический ключ</option><option value="biometric">Отпечаток пальца или биометрия</option></select></label>
    {method === "password" && <><label>Пароль приложения<input type="password" autoComplete="new-password" value={secret} onChange={(event) => setSecret(event.target.value)} /></label><label>Повтори пароль<input type="password" autoComplete="new-password" value={confirmSecret} onChange={(event) => setConfirmSecret(event.target.value)} /></label></>}
    {method === "pattern" && <><PatternEntry label="Нарисуй графический ключ (минимум 4 точки)" value={pattern} onChange={setPattern} /><PatternEntry label="Повтори графический ключ" value={confirmPattern} onChange={setConfirmPattern} /></>}
    {method === "biometric" && <p><Fingerprint size={16} /> {Capacitor.isNativePlatform() ? "Используется системная биометрия Android; при необходимости доступен PIN-код/пароль устройства." : "В браузере нужен защищённый адрес и биометрия устройства (WebAuthn)."}</p>}
    <button className="primary-button" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Настраиваем…" : config ? "Изменить способ блокировки" : "Включить блокировку"}</button>
    {config && <button className="text-button" type="button" onClick={() => { void appLock.disable().then(() => { setConfig(null); setMessage("Блокировка отключена."); }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Не удалось отключить блокировку.")); }}>Отключить блокировку</button>}
    {message && <p role="status"><ShieldCheck size={16} /> {message}</p>}{error && <p role="alert">{error}</p>}
    <p className="app-lock-note">Блокировка защищает доступ к экрану, но локальные данные в браузере и базе приложения не шифруются.</p>
  </section>;
}
