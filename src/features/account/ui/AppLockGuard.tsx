import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Capacitor } from "@capacitor/core";
import { Fingerprint, LockKeyhole } from "lucide-react";
import { appLock, type AppLockConfig } from "../../../core/platform/appLock";

function LockScreen({ config, onUnlocked }: { config: AppLockConfig; onUnlocked: () => void }) {
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const unlock = async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true); setError("");
    try {
      if (config?.method === "biometric") await appLock.authenticateBiometric();
      else if (!await appLock.verifySecret(secret)) throw new Error("Код не подошёл. Попробуй ещё раз.");
      onUnlocked();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось разблокировать приложение."); }
    finally { setBusy(false); }
  };
  return <main className="app-lock-screen" aria-labelledby="app-lock-title">
    <div className="app-lock-card">
      <span className="app-lock-icon" aria-hidden="true"><LockKeyhole /></span>
      <h1 id="app-lock-title">Сегодня заблокировано</h1>
      <p>{config?.method === "pattern" ? "Введи графический ключ." : config?.method === "password" ? "Введи пароль приложения." : "Подтверди личность, чтобы продолжить."}</p>
      {config?.method === "biometric" ? <button className="primary-button" disabled={busy} onClick={() => void unlock()}><Fingerprint size={18} />{busy ? "Проверяем…" : "Разблокировать"}</button> : <form onSubmit={(event) => void unlock(event)}>
        {config?.method === "pattern" ? <fieldset className="pattern-entry"><legend>Графический ключ</legend><div className="pattern-grid">{Array.from({ length: 9 }, (_, index) => { const dot = String(index + 1); const selected = secret.includes(dot); return <button key={dot} type="button" aria-label={`Точка ${dot}${selected ? ", выбрана" : ""}`} aria-pressed={selected} className={selected ? "selected" : ""} onClick={() => setSecret((value) => value.includes(dot) ? value : `${value}${dot}`)}>{dot}</button>; })}</div><button className="text-button" type="button" onClick={() => setSecret("")}>Очистить ключ</button></fieldset> : <label>Пароль<input autoFocus type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} /></label>}
        <button className="primary-button" type="submit" disabled={busy || !secret}>{busy ? "Проверяем…" : "Разблокировать"}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
    </div>
  </main>;
}

export function AppLockGuard({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppLockConfig | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [locked, setLocked] = useState(false);
  const configRef = useRef(config);
  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => {
    let active = true;
    let initialLoad = true;
    const refresh = () => {
      void appLock.loadConfig().then((next) => {
        if (!active) return;
        setConfig(next);
        if (initialLoad) setLocked(Boolean(next));
        initialLoad = false;
        setLoadError("");
        setLoaded(true);
      }).catch((error: unknown) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : "Не удалось проверить блокировку.");
        setLoaded(true);
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && configRef.current) setLocked(true);
    };
    window.addEventListener("segodnya-lock-changed", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    let removeAppState: (() => void) | undefined;
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/app").then(({ App }) => App.addListener("appStateChange", ({ isActive }) => { if (!isActive && configRef.current) setLocked(true); })).then((handle) => { if (active) removeAppState = () => { void handle.remove(); }; else void handle.remove(); });
    }
    refresh();
    return () => { active = false; window.removeEventListener("segodnya-lock-changed", refresh); document.removeEventListener("visibilitychange", onVisibility); removeAppState?.(); };
  }, []);
  if (!loaded) return <main className="app-lock-screen" role="status">Проверяем защиту приложения…</main>;
  if (loadError) return <main className="app-lock-screen" role="alert"><div className="app-lock-card"><h1>Не удалось проверить блокировку</h1><p>{loadError}</p><button className="primary-button" onClick={() => { setLoaded(false); setLoadError(""); void appLock.loadConfig().then((next) => { setConfig(next); setLoaded(true); }).catch((error: unknown) => { setLoadError(error instanceof Error ? error.message : "Не удалось проверить блокировку."); setLoaded(true); }); }}>Повторить</button></div></main>;
  if (locked && config) return <LockScreen config={config} onUnlocked={() => setLocked(false)} />;
  return children;
}
