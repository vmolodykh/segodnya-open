import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Pause, Play, Square } from "lucide-react";
import { focusRepository } from "../data/focusRepository";
import { focusElapsedSeconds, focusSessionLocalDate, type FocusMode, type FocusSession } from "../domain/focusSession";
import { focusCompletionService } from "../data/focusCompletionService";
import { taskRepository } from "../../tasks/data/taskRepository";
import { habitRepository } from "../../habits/data/habitRepository";
import { notificationService } from "../../../core/platform/notificationService";
import { localDate } from "../../tasks/domain/task";

const formatTime = (seconds: number) => `${String(Math.floor(seconds / 3600)).padStart(2, "0")}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
async function completeFocusSession(session: FocusSession, natural: boolean): Promise<FocusSession | null> {
  const ended = await focusCompletionService.complete(session.id, natural);
  if (!ended) return null;
  await notificationService.cancelFocusEnd(session.id);
  if ("Notification" in window && Notification.permission === "granted") {
    const title = natural ? (session.phase === "break" ? "Перерыв завершён" : "Фокус завершён") : "Фокус остановлен";
    new Notification(title, { body: `${Math.floor(ended.focusedSeconds / 60)} мин.` });
  }
  return ended;
}

export function FocusPage() {
  const loadedSessions = useLiveQuery(() => focusRepository.all(), [], [] as FocusSession[]);
  const loadedTasks = useLiveQuery(() => taskRepository.all(), [], [] as Awaited<ReturnType<typeof taskRepository.all>>);
  const loadedHabits = useLiveQuery(() => habitRepository.all(), [], [] as Awaited<ReturnType<typeof habitRepository.all>>);
  const sessions = loadedSessions.filter((item) => !item.deletedAt);
  const tasks = loadedTasks.filter((item) => item.status === "active" && !item.deletedAt);
  const habits = loadedHabits.filter((item) => item.status === "active" && !item.deletedAt);
  const session = sessions.find((item) => !item.endedAt) ?? null;
  const [mode, setMode] = useState<FocusMode>("pomodoro25");
  const [minutes, setMinutes] = useState(30);
  const [link, setLink] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const taskId = query.get("task");
    const habitId = query.get("habit");
    return taskId ? `task:${taskId}` : habitId ? `habit:${habitId}` : "";
  });
  const [clock, setClock] = useState(() => Date.now());
  const [finished, setFinished] = useState<FocusSession | null>(null);
  const [dismissedCompletionId, setDismissedCompletionId] = useState<string | null>(null);
  const [notificationStatus, setNotificationStatus] = useState("");
  const [needsExactAlarmSetting, setNeedsExactAlarmSetting] = useState(false);
  const [confirmEarlyFinish, setConfirmEarlyFinish] = useState(false);
  const [startError, setStartError] = useState("");
  const autoFinishId = useRef<string | null>(null);
  const initialLinkedHabitConfigured = useRef(false);
  const recoveredCompletion = sessions.find((item) => {
    if (!item.completedNaturally || !item.endedAt) return false;
    const age = clock - Date.parse(item.endedAt);
    return age >= 0 && age < 60_000;
  }) ?? null;
  const visibleFinished = finished ?? (recoveredCompletion?.id === dismissedCompletionId ? null : recoveredCompletion);
  useEffect(() => {
    if (initialLinkedHabitConfigured.current || !link.startsWith("habit:")) return;
    const habit = habits.find((item) => item.id === link.slice("habit:".length));
    if (!habit) return;
    initialLinkedHabitConfigured.current = true;
    if (habit.type === "duration") {
      setMode("custom");
      setMinutes(Math.max(1, Math.min(600, Math.round(habit.targetValue))));
    }
  }, [habits, link]);
  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    const onVisible = () => { if (document.visibilityState === "visible") setClock(Date.now()); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  const linkedTask = tasks.find((t) => t.id === session?.taskId); const linkedHabit = habits.find((h) => h.id === session?.habitId);
  const seconds = session ? focusElapsedSeconds(session, clock) : 0; const left = session?.plannedSeconds == null ? null : Math.max(0, session.plannedSeconds - seconds);
  const updateNotificationStatus = (result: Awaited<ReturnType<typeof notificationService.scheduleFocusEnd>>) => {
    setNeedsExactAlarmSetting(result === "inexact");
    setNotificationStatus(result === "inexact"
      ? "Сигнал поставлен, но может прийти с задержкой. Для точного времени можно разрешить будильники в настройках телефона."
      : result === "permission-denied"
        ? "Уведомления для Сегодня отключены. Разреши их в настройках телефона или браузера."
        : "");
  };
  const start = async (nextMode = mode, phase: FocusSession["phase"] = "focus", durationOverride?: number) => {
    const type = link.startsWith("task:") ? "task" : link.startsWith("habit:") ? "habit" : "none";
    const entity = link.split(":")[1] || null;
    const requestedDuration = durationOverride ?? (nextMode === "pomodoro25" ? 25 : nextMode === "long50" ? 50 : nextMode === "stopwatch" ? 0 : minutes);
    const duration = Math.max(1, Math.min(600, Math.round(requestedDuration)));
    setStartError("");
    try {
      const row = await focusRepository.start(nextMode, nextMode === "stopwatch" ? null : duration * 60, phase === "break" ? null : type === "task" ? entity : null, phase === "break" ? null : type === "habit" ? entity : null, phase);
      setFinished(null);
      setConfirmEarlyFinish(false);
      setNotificationStatus("");
      const focusTitle = phase === "break" ? "Перерыв" : type === "task" ? tasks.find((item) => item.id === entity)?.title ?? "Дело" : type === "habit" ? habits.find((item) => item.id === entity)?.title ?? "Привычка" : "Фокус";
      updateNotificationStatus(await notificationService.scheduleFocusEnd(row, focusTitle));
    } catch (cause) {
      setStartError(cause instanceof Error ? cause.message : "Не удалось запустить фокус.");
    }
  };
  const pause = async () => { if (!session) return; setConfirmEarlyFinish(false); const now = new Date(clock).toISOString(); const next = await focusRepository.update(session, session.pausedAt ? { pausedSeconds: session.pausedSeconds + Math.max(0, Math.floor((clock - Date.parse(session.pausedAt)) / 1000)), pausedAt: null } : { pausedAt: now }); if (next.pausedAt) { await notificationService.cancelFocusEnd(next.id); setNotificationStatus(""); } else { updateNotificationStatus(await notificationService.scheduleFocusEnd(next, next.phase === "break" ? "Перерыв" : linkedTask?.title ?? linkedHabit?.title ?? "Фокус")); } };
  const finish = async (natural: boolean, confirmed = false) => {
    if (!session) return;
    if (!natural && !confirmed && session.phase === "focus" && session.plannedSeconds !== null && (left ?? 0) > 0) {
      setConfirmEarlyFinish(true);
      return;
    }
    setConfirmEarlyFinish(false);
    const ended = await completeFocusSession(session, natural);
    if (ended) setFinished(ended);
  };
  useEffect(() => {
    if (!session || session.pausedAt || left !== 0) {
      if (!session || session.id !== autoFinishId.current) autoFinishId.current = null;
      return;
    }
    if (autoFinishId.current === session.id) return;
    autoFinishId.current = session.id;
    const sessionId = session.id;
    void completeFocusSession(session, true).then((ended) => {
      if (ended) setFinished(ended);
    }).catch(() => {
      if (autoFinishId.current === sessionId) autoFinishId.current = null;
    });
  }, [left, session]);
  const recent = sessions.filter((s) => s.endedAt).slice(0, 10);
  const totalToday = sessions.filter((s) => s.phase === "focus" && focusSessionLocalDate(s) === localDate()).reduce((n, s) => n + (s.focusedSeconds || focusElapsedSeconds(s)), 0);
  const suggestedBreakMinutes = visibleFinished?.mode === "long50" ? 10 : 5;
  return <>
    <div className="page-heading"><div><p className="eyebrow">Один спокойный отрезок за раз</p><h1>Фокус</h1></div></div>
    {session ? <section className="focus-card"><p>{session.mode === "stopwatch" ? "Секундомер" : left === 0 ? "Время вышло" : `Осталось ${formatTime(left ?? 0)}`}</p><strong className="focus-clock">{formatTime(session.mode === "stopwatch" ? seconds : left ?? 0)}</strong><h2>{linkedTask?.title ?? linkedHabit?.title ?? "Без привязки"}</h2>{session.pausedAt ? <p>Пауза</p> : <p>Фокус идёт · {formatTime(seconds)}</p>}{notificationStatus && <p role="status">{notificationStatus}</p>}{needsExactAlarmSetting && <button className="secondary-button" onClick={async () => { const allowed = await notificationService.openExactAlarmSettings(); if (allowed) updateNotificationStatus(await notificationService.scheduleFocusEnd(session, linkedTask?.title ?? linkedHabit?.title ?? "Фокус")); }}>{"Разрешить точные сигналы"}</button>}{confirmEarlyFinish && <div className="settings-card" role="alert"><p>Завершить раньше и сохранить {Math.floor(seconds / 60)} мин фокуса?</p><div className="focus-actions"><button className="primary-button" onClick={() => void finish(false, true)}>Сохранить и завершить</button><button className="text-button" onClick={() => setConfirmEarlyFinish(false)}>Продолжить фокус</button></div></div>}<div className="focus-actions"><button className="secondary-button" onClick={() => void pause()}>{session.pausedAt ? <Play /> : <Pause />}{session.pausedAt ? "Продолжить" : "Пауза"}</button><button className="primary-button" onClick={() => void finish(left === 0)}><Square /> Завершить</button></div></section>
      : visibleFinished ? <section className="settings-card"><h2><Check size={18} /> {visibleFinished.phase === "break" ? "Перерыв завершён" : "Фокус завершён"}</h2><p>{Math.floor(visibleFinished.focusedSeconds / 60)} минут сохранено в истории. {visibleFinished.phase === "focus" ? "Можно сделать короткий перерыв." : "Готов(а) продолжать, когда удобно."}</p><div className="focus-actions">{visibleFinished.phase === "focus" && <button className="primary-button" onClick={() => void start("custom", "break", suggestedBreakMinutes)}>Начать перерыв · {suggestedBreakMinutes} мин</button>}{visibleFinished.taskId && <button className="secondary-button" onClick={async () => { await taskRepository.complete(visibleFinished.taskId!); setFinished(null); setDismissedCompletionId(visibleFinished.id); }}>Отметить дело выполненным</button>}<button className="text-button" onClick={() => { setFinished(null); setDismissedCompletionId(visibleFinished.id); }}>Готово</button></div></section>
      : <section className="settings-card"><h2>Начать фокус</h2><label>Режим<select value={mode} onChange={(e) => setMode(e.target.value as FocusMode)}><option value="pomodoro25">25 минут · Pomodoro</option><option value="long50">50 минут</option><option value="custom">Своя длительность</option><option value="stopwatch">Секундомер</option></select></label>{mode === "custom" && <label>Минут<input type="number" min="1" max="600" value={minutes} onChange={(e) => setMinutes(Math.max(1, Math.min(600, Number(e.target.value) || 1)))} /></label>}<label>Привязать к делу или привычке<select aria-label="Связать фокус с" value={link} onChange={(e) => { const next = e.target.value; setLink(next); if (next.startsWith("habit:")) { const habit = habits.find((item) => item.id === next.slice("habit:".length)); if (habit?.type === "duration") { setMode("custom"); setMinutes(Math.max(1, Math.min(600, Math.round(habit.targetValue)))); } } }}><option value="">Без привязки</option><optgroup label="Дела">{tasks.map((t) => <option value={`task:${t.id}`} key={t.id}>{t.title}</option>)}</optgroup><optgroup label="Привычки">{habits.map((h) => <option value={`habit:${h.id}`} key={h.id}>{h.title}</option>)}</optgroup></select></label>{startError && <p role="alert">{startError}</p>}<div className="focus-actions"><button className="primary-button" onClick={() => void start()}><Play /> Начать</button><button className="text-button" onClick={() => { if ("Notification" in window) void Notification.requestPermission(); }}>Включить уведомления</button></div></section>}
    <section className="section"><div className="section-head"><h2>Сегодня в фокусе</h2><span>{Math.floor(totalToday / 60)} мин</span></div><h2>История</h2>{recent.length ? recent.map((s) => <div className="trash-row" key={s.id}><span>{s.phase === "break" ? "Перерыв" : s.taskId ? loadedTasks.find((t) => t.id === s.taskId)?.title ?? "Дело" : s.habitId ? loadedHabits.find((h) => h.id === s.habitId)?.title ?? "Привычка" : "Без привязки"}</span><span>{s.startedAt.slice(0, 16).replace("T", " ")} · {Math.floor(s.focusedSeconds / 60)} мин</span></div>) : <div className="quiet-empty">Здесь появятся завершённые отрезки</div>}</section>
  </>;
}
