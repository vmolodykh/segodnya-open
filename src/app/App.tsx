import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BrowserRouter,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  ArchiveRestore,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  Clock3,
  Inbox,
  ListChecks,
  ListTodo,
  Plus,
  Play,
  Search,
  Settings as SettingsIcon,
  SkipForward,
  Sparkles,
  Star,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { androidBackAction } from "../core/platform/androidBack";
import { androidUpdater } from "../core/platform/androidUpdater";
import { pwaUpdater } from "../core/platform/pwaUpdater";
import { recognizeTaskTitle } from "../core/platform/voiceInput";
import { focusCompletionService } from "../features/focus/data/focusCompletionService";
import type { AppSettings } from "../core/database/database";
import { localDataService } from "../core/database/localDataService";
import { notificationService, type NotificationRuntimeStatus } from "../core/platform/notificationService";
import { destinationForNotification } from "../core/platform/notificationNavigation";
import { APP_BUILD, APP_VERSION, updateService, type ReleaseInfo } from "../core/platform/updateService";
import { getSyncIndicator, type SyncIndicator } from "../core/sync/syncIndicator";
import { taskRepository } from "../features/tasks/data/taskRepository";
import { taskStepRepository } from "../features/tasks/data/taskStepRepository";
import { defaultNotificationPreferences, settingsRepository } from "../features/tasks/data/settingsRepository";
import {
  localDate,
  type Task,
  type TaskDraft,
  type TaskStep,
} from "../features/tasks/domain/task";
import { todayService } from "../features/today/domain/todayService";
import { formatLocalDate } from "../shared/dates/formatLocalDate";
const HabitPage = lazy(() => import("../features/habits/ui/HabitPage").then((module) => ({ default: module.HabitPage })));
const PlanPage = lazy(() => import("../features/planning/ui/PlanPage").then((module) => ({ default: module.PlanPage })));
const FocusPage = lazy(() => import("../features/focus/ui/FocusPage").then((module) => ({ default: module.FocusPage })));
const ReviewPage = lazy(() => import("../features/reviews/ui/ReviewPage").then((module) => ({ default: module.ReviewPage })));
const LegacyImportCard = lazy(() => import("../features/migration/ui/LegacyImportCard").then((module) => ({ default: module.LegacyImportCard })));
const TodayCompanion = lazy(() => import("../features/today/ui/TodayCompanion").then((module) => ({ default: module.TodayCompanion })));
const CloudAccountCard = lazy(() => import("../features/account/ui/CloudAccountCard").then((module) => ({ default: module.CloudAccountCard })));
const AppLockSettings = lazy(() => import("../features/account/ui/AppLockSettings").then((module) => ({ default: module.AppLockSettings })));
const DataBackupCard = lazy(() => import("../features/data/ui/DataBackupCard").then((module) => ({ default: module.DataBackupCard })));
const GlobalSearchDialog = lazy(() => import("../features/search/ui/GlobalSearchDialog").then((module) => ({ default: module.GlobalSearchDialog })));
import { reminderRepository } from "../features/reminders/data/reminderRepository";
import { planningRepository } from "../features/planning/data/planningRepository";
import type { SearchHit } from "../features/search/domain/globalSearch";
import { AppLockGuard } from "../features/account/ui/AppLockGuard";

type UndoItem = { label: string; run: () => Promise<void> };
type TaskEditorDraft = TaskDraft & { reminderTime: string | null };
const blankDraft = (date: string | null): TaskEditorDraft => ({
  title: "",
  note: "",
  scheduledDate: date,
  deadline: null,
  priority: "none",
  isDailyHighlight: false,
  estimatedMinutes: null,
  timeOfDay: null,
  scheduledTime: null,
  someday: false,
  projectId: null,
  goalId: null,
  areaId: null,
  recurrenceRule: null,
  reminderId: null,
  reminderTime: null,
});

function AppShell() {
  const loadedTasks = useLiveQuery(() => taskRepository.all(), [], [] as Task[]);
  const tasks = loadedTasks;
  const diagnostics = useLiveQuery(() => localDataService.diagnostics(), [], { schemaVersion: 2, databaseReady: false, taskCount: 0, stepCount: 0 });
  const [settings, setSettings] = useState<AppSettings>({ id: "main", theme: "system", textSize: "normal", notifications: defaultNotificationPreferences });
  const settingsTouched = useRef(false);
  const notificationQueue = useRef(Promise.resolve());
  const theme = settings.theme;
  const textSize = settings.textSize;
  const notificationPreferences = settings.notifications ?? defaultNotificationPreferences;
  const notificationSettings = settings.notifications;
  const [dayKey, setDayKey] = useState(() => localDate());
  const [currentTime, setCurrentTime] = useState(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  });
  const [undo, setUndo] = useState<UndoItem | null>(null);
  const [toast, setToast] = useState("");
  const [editor, setEditor] = useState<{
    task?: Task;
    date: string | null;
  } | null>(null);
  const [collapsed, setCollapsed] = useState(true);
  const [inboxCursor, setInboxCursor] = useState(0);
  const [taskView, setTaskView] = useState("all");
  const [taskSearch, setTaskSearch] = useState("");
  const [captureTitle, setCaptureTitle] = useState("");
  const [releaseCheck, setReleaseCheck] = useState<{ release: ReleaseInfo; updateAvailable: boolean } | null>(null);
  const [checkingRelease, setCheckingRelease] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updatingWeb, setUpdatingWeb] = useState(false);
  const [releaseError, setReleaseError] = useState("");
  const [updateMessage, setUpdateMessage] = useState("");
  const [pwaUpdateReady, setPwaUpdateReady] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [deferredNowTaskIds, setDeferredNowTaskIds] = useState<string[]>([]);
  const [morningPlanRequest, setMorningPlanRequest] = useState(0);
  const [eveningCloseRequest, setEveningCloseRequest] = useState(0);
  const [notificationMessage, setNotificationMessage] = useState("");
  const [notificationRuntime, setNotificationRuntime] = useState<NotificationRuntimeStatus | null>(null);
  const [syncIndicator, setSyncIndicator] = useState<SyncIndicator>(() => getSyncIndicator({ authenticated: false, online: typeof navigator === "undefined" || navigator.onLine }));
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    let active = true;
    let authenticated = false;
    let unsubscribeAuth: (() => void) | undefined;
    let refreshTimer: number | undefined;
    const refresh = async () => {
      if (!active) return;
      if (!authenticated) {
        setSyncIndicator(getSyncIndicator({ authenticated, online: navigator.onLine }));
        return;
      }
      try {
        const { cloudSyncService } = await import("../core/sync/cloudSyncService");
        const snapshot = await cloudSyncService.diagnostics();
        if (active) setSyncIndicator(getSyncIndicator({ authenticated, online: navigator.onLine, status: snapshot, queueLength: snapshot.queueLength, failedOperations: snapshot.failedOperations }));
      } catch {
        if (active) setSyncIndicator({ state: "error", label: "Ошибка синхронизации", description: "Не удалось проверить состояние облака." });
      }
    };
    void import("../core/sync/authService").then(({ authService }) => {
      if (!active) return;
      unsubscribeAuth = authService.subscribe((user) => {
        authenticated = Boolean(user && !user.isAnonymous);
        void refresh();
      });
    });
    const onChange = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { refreshTimer = undefined; void refresh(); }, 250);
    };
    window.addEventListener("segodnya-sync-status", onChange);
    window.addEventListener("segodnya-data-changed", onChange);
    window.addEventListener("segodnya-data-rescope", onChange);
    window.addEventListener("online", onChange);
    window.addEventListener("offline", onChange);
    return () => {
      active = false;
      unsubscribeAuth?.();
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      window.removeEventListener("segodnya-sync-status", onChange);
      window.removeEventListener("segodnya-data-changed", onChange);
      window.removeEventListener("segodnya-data-rescope", onChange);
      window.removeEventListener("online", onChange);
      window.removeEventListener("offline", onChange);
    };
  }, []);
  useEffect(() => {
    let active = true;
    const loadSettings = () => { void settingsRepository.get().then((saved) => { if (active && !settingsTouched.current) setSettings(saved); }); };
    loadSettings();
    const globalChange = (event: Event) => {
      const enabled = (event as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
      if (typeof enabled === "boolean") setSettings((current) => ({ ...current, notifications: { ...defaultNotificationPreferences, ...current.notifications, enabled } }));
    };
    window.addEventListener("segodnya-notifications-global-change", globalChange);
    return () => { active = false; window.removeEventListener("segodnya-notifications-global-change", globalChange); };
  }, []);
  useEffect(() => {
    if (!notificationSettings) return;
    const apply = () => {
      if ((window as Window & { __segodnyaNotificationsReady?: boolean }).__segodnyaNotificationsReady !== true) return;
      if (Capacitor.isNativePlatform()) void notificationService.applyPreferences(notificationSettings, false);
    };
    apply(); window.addEventListener("segodnya-notifications-ready", apply);
    return () => window.removeEventListener("segodnya-notifications-ready", apply);
  }, [notificationSettings]);
  useEffect(() => {
    let running = false;
    let disposed = false;
    let removeAppStateListener: (() => void) | null = null;
    const reconcile = async () => {
      if (running) return;
      running = true;
      try {
        const recovered = await focusCompletionService.reconcileExpired();
        if (recovered.length) {
          await Promise.all(recovered.map((session) => notificationService.cancelFocusEnd(session.id)));
          window.dispatchEvent(new Event("segodnya-data-changed"));
        }
      } finally { running = false; }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void reconcile(); };
    void reconcile();
    const interval = window.setInterval(() => void reconcile(), 30_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/app").then(({ App: NativeApp }) => NativeApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) {
          void reconcile().then(() => notificationService.reconcileNativeSchedules()).catch(() => undefined);
        }
      })).then((listener) => {
        if (disposed) void listener.remove();
        else removeAppStateListener = () => { void listener.remove(); };
      }).catch(() => undefined);
    }
    return () => {
      disposed = true;
      removeAppStateListener?.();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setDayKey(localDate(now));
      setCurrentTime(`${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`);
    };
    const interval = window.setInterval(updateClock, 30_000);
    window.addEventListener("focus", updateClock);
    document.addEventListener("visibilitychange", updateClock);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", updateClock);
      document.removeEventListener("visibilitychange", updateClock);
    };
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "k") {
        event.preventDefault();
        setQuickAddOpen(false);
        setSearchOpen(true);
      } else if (event.key === "Escape") {
        if (searchOpen) setSearchOpen(false);
        else if (quickAddOpen) setQuickAddOpen(false);
        else if (editor) setEditor(null);
      } else if (!typing && !editor && !searchOpen && !quickAddOpen && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (key === "n") {
          event.preventDefault();
          setQuickAddOpen(false);
          setEditor({ date: location.pathname === "/" ? localDate() : null });
        } else if (key === "f") {
          event.preventDefault();
          navigate("/focus");
        } else if (key === "t") {
          event.preventDefault();
          navigate("/");
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editor, location.pathname, navigate, quickAddOpen, searchOpen]);
  useEffect(() => {
    setDeferredNowTaskIds([]);
  }, [dayKey]);
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
    let active = true;
    let removeListener: (() => Promise<void>) | undefined;
    void import("@capacitor/app").then(({ App: NativeApp }) => NativeApp.addListener("backButton", ({ canGoBack }) => {
      const action = androidBackAction({ hasOverlay: Boolean(editor || searchOpen || quickAddOpen), canGoBack, isHome: location.pathname === "/" });
      if (action === "close-overlay") { if (searchOpen) setSearchOpen(false); else if (quickAddOpen) setQuickAddOpen(false); else setEditor(null); }
      else if (action === "history") window.history.back();
      else if (action === "home") navigate("/", { replace: true });
      else void NativeApp.exitApp();
    })).then((listener) => {
      if (active) removeListener = () => listener.remove();
      else void listener.remove();
    }).catch(() => undefined);
    return () => { active = false; void removeListener?.(); };
  }, [editor, location.pathname, navigate, quickAddOpen, searchOpen]);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let removeListener: (() => Promise<void>) | undefined;
    void import("@capacitor/local-notifications").then(({ LocalNotifications }) =>
      LocalNotifications.addListener("localNotificationActionPerformed", async ({ notification }) => {
        const destination = destinationForNotification(notification.extra as Record<string, unknown> | undefined);
        if (!destination) return;
        if (destination.kind === "focus") { navigate("/focus"); return; }
        if (destination.kind === "habits") { navigate("/habits"); return; }
        if (destination.kind === "overview") { navigate("/overview"); return; }
        if (destination.kind === "tasks") {
          if (destination.taskId) {
            const task = await taskRepository.get(destination.taskId);
            if (task && !task.deletedAt) { setEditor({ task, date: task.scheduledDate }); return; }
          }
          navigate("/tasks");
          return;
        }
        navigate("/");
        if (destination.openMorning) setMorningPlanRequest((value) => value + 1);
        if (destination.openEvening) setEveningCloseRequest((value) => value + 1);
      }),
    ).then((listener) => {
      if (active) removeListener = () => listener.remove();
      else void listener.remove();
    }).catch(() => undefined);
    return () => { active = false; void removeListener?.(); };
  }, [navigate]);
  useEffect(() => {
    let active = true;
    if (location.pathname !== "/settings" || !Capacitor.isNativePlatform()) { setNotificationRuntime(null); return; }
    void notificationService.runtimeStatus().then((status) => { if (active) setNotificationRuntime(status); }).catch(() => { if (active) setNotificationRuntime(null); });
    return () => { active = false; };
  }, [location.pathname, notificationSettings]);
  useEffect(() => {
    let cancelled = false;
    let unsubscribeAuth: (() => void) | undefined;
    let stopCloud: (() => void) | undefined;
    let currentUid: string | null = null;
    let generation = 0;
    void import("../core/sync/authService").then(({ authService }) => {
      if (cancelled) return;
      unsubscribeAuth = authService.subscribe((user) => {
        currentUid = user?.uid ?? null;
        const load = ++generation;
        if (!user) {
          stopCloud?.();
          stopCloud = undefined;
          return;
        }
        if (stopCloud) return;
        void import("../core/sync/cloudSyncService").then(({ cloudSyncService }) => {
          if (cancelled || generation !== load || currentUid !== user.uid) return;
          stopCloud = cloudSyncService.start();
        });
      });
    });
    return () => { cancelled = true; generation += 1; unsubscribeAuth?.(); stopCloud?.(); };
  }, []);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      document.documentElement.dataset.theme = theme === "system" ? (preference.matches ? "dark" : "light") : theme;
    };
    applyTheme();
    document.documentElement.dataset.textSize = textSize;
    if (theme !== "system") return;
    preference.addEventListener("change", applyTheme);
    return () => preference.removeEventListener("change", applyTheme);
  }, [theme, textSize]);
  useEffect(() => {
    if (location.pathname !== "/settings") return;
    let active = true;
    void updateService.check().then((result) => {
      if (active) setReleaseCheck(result);
    }).catch(() => {
      if (active) setReleaseError("Не удалось проверить последнюю версию. Проверь подключение и попробуй ещё раз.");
    }).finally(() => { if (active) setCheckingRelease(false); });
    return () => { active = false; };
  }, [location.pathname]);
  useEffect(() => pwaUpdater.subscribe(setPwaUpdateReady), []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(""), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);
  const announceUndo = (label: string, run: UndoItem["run"]) => {
    setUndo({ label, run });
    setToast(label);
  };
  const saveTask = async (draft: TaskEditorDraft, task?: Task, pendingSteps: string[] = []) => {
    const { reminderTime, ...taskDraft } = draft;
    const savedTask = task ? await taskRepository.update(task.id, taskDraft) : await taskRepository.create(taskDraft);
    if (reminderTime) {
      const reminder = await reminderRepository.setTaskReminder(savedTask.id, savedTask.scheduledDate ?? localDate(), reminderTime, task?.reminderId, savedTask.title);
      await taskRepository.update(savedTask.id, { reminderId: reminder.id });
    } else if (task?.reminderId) {
      await reminderRepository.remove(task.reminderId);
      await taskRepository.update(savedTask.id, { reminderId: null });
    }
    if (!task && pendingSteps.length) {
      for (const title of pendingSteps) await taskStepRepository.create(savedTask.id, title);
    }
    setEditor(null);
    setToast(
      task
        ? "Изменения сохранены"
        : draft.scheduledDate
          ? "Добавлено на сегодня"
          : "Добавлено во входящие",
    );
  };
  const updateNotificationPreferences = async (changes: Partial<typeof defaultNotificationPreferences>) => {
    const next = { ...notificationPreferences, ...changes };
    settingsTouched.current = true;
    setSettings((current) => ({ ...current, notifications: next }));
    const savePromise = notificationQueue.current.catch(() => undefined).then(() => settingsRepository.update({ notifications: next }));
    notificationQueue.current = savePromise.then(() => undefined);
    const saved = await savePromise;
    if (!Capacitor.isNativePlatform()) { setNotificationMessage("Планирование системных уведомлений доступно в приложении Android."); return; }
    const requestsPermission = Object.entries(changes).some(([key, value]) => typeof value === "boolean" && value && !notificationPreferences[key as keyof typeof notificationPreferences]);
    const scheduled = await notificationService.applyPreferences(saved.notifications ?? next, requestsPermission);
    setNotificationMessage(scheduled ? "Настройки уведомлений сохранены." : "Разрешение на уведомления не выдано. Его можно включить в настройках устройства.");
  };
  const toggleDone = async (task: Task) => {
    if (task.status === "completed") {
      await taskRepository.uncomplete(task.id);
      setToast("Задача возвращена");
      return;
    }
    await taskRepository.complete(task.id);
    announceUndo("Задача выполнена", async () => {
      await taskRepository.uncomplete(task.id);
    });
  };
  const remove = async (task: Task) => {
    await taskRepository.softDelete(task.id);
    announceUndo("Задача удалена", async () => taskRepository.restore(task.id));
  };
  const reschedule = async (task: Task, date: string | null) => {
    const previous = { scheduledDate: task.scheduledDate, someday: task.someday };
    await taskRepository.update(task.id, { scheduledDate: date, someday: false });
    announceUndo(
      date
        ? `Перенесено: ${date === localDate() ? "сегодня" : formatLocalDate(date)}`
        : "Возвращено во входящие",
      async () => {
        await taskRepository.update(task.id, previous);
      },
    );
  };
  const toggleSomeday = async (task: Task) => {
    const previous = { scheduledDate: task.scheduledDate, someday: task.someday };
    const nextSomeday = !task.someday;
    await taskRepository.update(task.id, { scheduledDate: null, someday: nextSomeday });
    announceUndo(nextSomeday ? "Отложено на когда-нибудь" : "Возвращено во входящие", async () => {
      await taskRepository.update(task.id, previous);
    });
  };
  const deferNowTask = (taskId: string) => {
    setDeferredNowTaskIds((current) => [...current.filter((id) => id !== taskId), taskId]);
    window.setTimeout(() => {
      setDeferredNowTaskIds((current) => current.filter((id) => id !== taskId));
    }, 60 * 60 * 1000);
  };
  const inbox = useMemo(() => todayService.inbox(tasks), [tasks]);
  const today = useMemo(
    () => todayService.forDate(tasks, dayKey),
    [tasks, dayKey],
  );
  const recommendation = useMemo(() => todayService.nextAction(tasks, dayKey, currentTime, deferredNowTaskIds), [tasks, dayKey, currentTime, deferredNowTaskIds]);
  const doneCount = today.completed.length;
  const totalToday = today.highlights.length + today.others.length + doneCount;
  const nav = (
    <nav className="nav" aria-label="Основная навигация">
      <NavLink to="/" end>
        <CalendarDays />
        <span>Сегодня</span>
      </NavLink>
      <NavLink to="/plan">
        <CalendarRange />
        <span>План</span>
      </NavLink>
      <NavLink to="/tasks">
        <ListTodo />
        <span>Дела</span>
        {inbox.length > 0 && <b className="nav-count">{inbox.length}</b>}
      </NavLink>
      <NavLink to="/habits">
        <ListChecks />
        <span>Привычки</span>
      </NavLink>
      <NavLink to="/overview">
        <Sparkles />
        <span>Обзор</span>
      </NavLink>
    </nav>
  );
  const rows = (items: Task[], list: "today" | "inbox" | "all" | "trash" | "archive") => (
    <div className="task-list">
      {items.map((task, index) => (
        <TaskRow
          key={task.id}
          task={task}
          list={list}
          first={index === 0}
          last={index === items.length - 1}
          onToggle={() => list === "trash" ? void taskRepository.restore(task.id).then(() => setToast("Задача восстановлена")) : void toggleDone(task)}
          onEdit={() => setEditor({ task, date: task.scheduledDate })}
          onDelete={() => list === "trash" ? void taskRepository.restore(task.id).then(() => setToast("Задача восстановлена")) : void remove(task)}
          onReschedule={(date) => void reschedule(task, date)}
          onSomeday={() => void toggleSomeday(task)}
          onMove={(direction) => {
            const sorted = [...items].sort((a, b) => a.order - b.order);
            const i = sorted.findIndex((x) => x.id === task.id);
            const other = sorted[i + (direction === "up" ? -1 : 1)];
            if (other) {
              void taskRepository.reorder(task.id, other.order);
              void taskRepository.reorder(other.id, task.order);
            }
          }}
          onDropReorder={(draggedId) => {
            if (list === "trash") return;
            const dragged = items.find((item) => item.id === draggedId);
            if (dragged && dragged.id !== task.id) {
              void taskRepository.reorder(dragged.id, task.order);
              void taskRepository.reorder(task.id, dragged.order);
            }
          }}
        />
      ))}
    </div>
  );
  const section = (
    name: string,
    items: Task[],
    list: "today" | "inbox" | "all",
  ) => (
    <section className="section">
      <div className="section-head">
        <h2>{name}</h2>
        <span>{items.length}</span>
      </div>
      {items.length ? (
        rows(items, list)
      ) : (
        <div className="quiet-empty">Пока пусто</div>
      )}
    </section>
  );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">с</span>
          <div>
            <strong>Сегодня</strong>
            <small>v{APP_VERSION} · спокойный план на день</small>
          </div>
        </div>
        {nav}
        <div className="sidebar-note">
          Ваши задачи хранятся на этом устройстве
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="mobile-brand">
            <span className="brand-mark">с</span>
            <strong>Сегодня</strong>
            <span className="version-badge" aria-label={`Версия ${APP_VERSION}`}>v{APP_VERSION}</span>
          </div>
          <button className="search-trigger" aria-label="Открыть поиск" onClick={() => setSearchOpen(true)}><Search size={17} /><span>Поиск</span><kbd>Ctrl K</kbd></button>
          <NavLink className="settings-shortcut" to="/settings" aria-label="Настройки"><SettingsIcon size={17} /><span>Настройки</span></NavLink>
          <div className={`local-indicator sync-indicator sync-${syncIndicator.state}`} role="status" aria-live="polite" title={syncIndicator.description}>
            <span aria-hidden="true" /> {syncIndicator.label}
          </div>
        </header>
        <div className="content">
          <Suspense fallback={<div className="quiet-empty">Открываем раздел…</div>}><Routes>
            <Route
              path="/"
              element={
                <>
                  <div className="page-heading">
                    <div>
                      <p className="eyebrow">
                        {formatLocalDate(dayKey, "EEEE, d MMMM")}
                      </p>
                      <h1>Сегодня</h1>
                    </div>
                    <button
                      className="primary-button"
                      onClick={() => setEditor({ date: dayKey })}
                    >
                      <Plus size={18} /> Добавить дело
                    </button>
                  </div>
                  <div className="day-summary">
                    <div className="summary-icon">
                      <CalendarDays size={19} />
                    </div>
                    <span>
                      {today.highlights.length} главных · {today.others.length}{" "}
                      других дел
                    </span>
                    <span className="summary-spacer" />
                    <strong>
                      {doneCount} из {totalToday} выполнено
                    </strong>
                  </div>
                  <div className={`home-sync-status sync-${syncIndicator.state}`} role="status" aria-live="polite">
                    <span className="home-sync-dot" aria-hidden="true" />
                    <strong>{syncIndicator.label}</strong>
                    <span>{syncIndicator.description}</span>
                  </div>
                  {totalToday === 0 && (
                    <div className="empty-state">
                      <div className="empty-orbit">
                        <CalendarDays size={25} />
                      </div>
                      <h2>Сегодня пока свободно</h2>
                      <p>Добавь дело или выбери что-то из входящих.</p>
                      <button
                        className="primary-button"
                        onClick={() => setEditor({ date: localDate() })}
                      >
                        <Plus size={18} /> Добавить дело
                      </button>
                      <div className="empty-actions">
                        <button className="text-button" onClick={() => navigate("/tasks")}>Выбрать из списка</button>
                        <button className="text-button" onClick={() => navigate("/habits")}>Добавить привычку</button>
                        <button className="text-button" onClick={() => setMorningPlanRequest((request) => request + 1)}>Спланировать день</button>
                        {inbox.length > 0 && <button className="text-button" onClick={() => navigate("/inbox")}>Перейти во входящие</button>}
                      </div>
                    </div>
                  )}
                  {totalToday > 0 &&
                    section("Главное", today.highlights, "today")}
                  {today.highlights.length > 3 && (
                    <p className="quiet-empty" role="status">
                      В главном списке больше трёх дел — попробуй оставить самое важное.
                    </p>
                  )}
                  {totalToday > 0 && recommendation && (
                    <section className="settings-card">
                      <p className="eyebrow">СЕЙЧАС · Почему эта?</p>
                      <h2>{recommendation.task.title}</h2>
                      <p>{recommendation.reason}</p>
                      {recommendation.next && <p className="task-meta">Следующее: {recommendation.next.title}</p>}
                      <div className="now-actions">
                        <button className="primary-button" onClick={() => navigate(`/focus?task=${recommendation.task.id}`)}><Clock3 size={16} /> Начать фокус</button>
                        {recommendation.next && <button className="secondary-button" onClick={() => deferNowTask(recommendation.task.id)}><SkipForward size={16} /> Не сейчас</button>}
                      </div>
                    </section>
                  )}
                  {totalToday > 0 && section("Дела", today.others, "today")}
                  <TodayCompanion tasks={tasks} taskDoneCount={doneCount} taskTotalCount={totalToday} openMorningRequest={morningPlanRequest} openEveningRequest={eveningCloseRequest} />
                  {today.completed.length > 0 && (
                    <section className="completed-section">
                      <button
                        className="completed-toggle"
                        onClick={() => setCollapsed(!collapsed)}
                        aria-expanded={!collapsed}
                      >
                        <span>
                          <Check size={16} /> Выполнено сегодня{" "}
                          <b>{doneCount}</b>
                        </span>
                        {collapsed ? (
                          <ChevronDown size={18} />
                        ) : (
                          <ChevronUp size={18} />
                        )}
                      </button>
                      {!collapsed && rows(today.completed, "today")}
                    </section>
                  )}
                </>
              }
            />
            <Route
              path="/inbox"
              element={
                <>
                  <div className="page-heading">
                    <div>
                      <p className="eyebrow">Запиши сейчас — разберёшь потом</p>
                      <h1>Входящие</h1>
                    </div>
                    <button
                      className="primary-button"
                      onClick={() => setEditor({ date: null })}
                    >
                      <Plus size={18} /> Добавить дело
                    </button>
                  </div>
                  <div className="capture-box">
                    <input
                      aria-label="Быстро добавить задачу"
                      placeholder="Что нужно сделать?"
                      value={captureTitle}
                      onChange={(e) => setCaptureTitle(e.target.value)}
                      onKeyDown={async (e) => {
                        const title = captureTitle.trim();
                        if (e.key === "Enter" && title) {
                          await taskRepository.create({
                            ...blankDraft(null),
                            title,
                          });
                          setCaptureTitle("");
                        }
                      }}
                    />
                    <button aria-label="Надиктовать задачу" title="Голосовой ввод" onClick={async () => {
                      try { const transcript = await recognizeTaskTitle(); setCaptureTitle((current) => `${current}${current ? " " : ""}${transcript}`); }
                      catch (error) { setToast(error instanceof Error ? error.message : "Не удалось распознать речь"); }
                    }}><span aria-hidden="true">🎙</span></button>
                    <button
                      aria-label="Добавить во входящие"
                      onClick={async () => {
                        if (captureTitle.trim()) {
                          await taskRepository.create({
                            ...blankDraft(null),
                            title: captureTitle,
                          });
                          setCaptureTitle("");
                        }
                      }}
                    >
                      <Plus />
                    </button>
                  </div>
                  {inbox.length > 0 && (() => {
                    const task = inbox[Math.min(inboxCursor, inbox.length - 1)];
                    return task ? <div className="review-card inbox-review" role="region" aria-label="Разобрать входящие">
                      <div className="inbox-review-copy">
                        <p className="eyebrow">Разобрать по одному · {Math.min(inboxCursor + 1, inbox.length)} из {inbox.length}</p>
                        <strong>{task.title}</strong>
                        {task.note && <p>{task.note}</p>}
                      </div>
                      <div className="inbox-review-actions">
                        <button className="primary-button" onClick={() => void reschedule(task, dayKey)}>Сегодня</button>
                        <label className="date-action">Дата<input aria-label={`Дата для ${task.title}`} type="date" min={dayKey} onChange={(event) => { if (event.target.value) void reschedule(task, event.target.value); }} /></label>
                        <button className="secondary-button" onClick={() => setEditor({ task, date: null })}>Проект / детали</button>
                        <button className="secondary-button" onClick={() => void toggleSomeday(task)}>Когда-нибудь</button>
                        <button className="text-button" onClick={() => setInboxCursor((current) => (current + 1) % inbox.length)}>Следующее</button>
                        <button className="delete-button" onClick={() => void remove(task)}>Удалить</button>
                      </div>
                    </div> : null;
                  })()}
                  {inbox.length ? (
                    rows(inbox, "inbox")
                  ) : (
                    <div className="empty-state compact">
                      <div className="empty-orbit">
                        <Inbox size={24} />
                      </div>
                      <h2>Во входящих ничего нет</h2>
                      <p>Новые задачи без даты появятся здесь.</p>
                    </div>
                  )}
                </>
              }
            />
            <Route
              path="/tasks"
              element={
                <>
                  <div className="page-heading">
                    <div><p className="eyebrow">Входящие · даты · архив</p><h1>Дела</h1></div>
                    <button
                      className="primary-button"
                      onClick={() => setEditor({ date: null })}
                    >
                      <Plus size={18} /> Добавить дело
                    </button>
                  </div>
                  <div className="task-filters"><label>Список<select value={taskView} onChange={(e) => setTaskView(e.target.value)}><option value="all">Все дела</option><option value="inbox">Входящие</option><option value="today">Сегодня</option><option value="upcoming">Предстоящие</option><option value="someday">Когда-нибудь</option><option value="completed">Завершённые</option><option value="archive">Архив</option><option value="trash">Корзина</option></select></label><input aria-label="Поиск дел" placeholder="Найти дело" value={taskSearch} onChange={(e) => setTaskSearch(e.target.value)} /><NavLink className="secondary-button" to="/inbox"><Inbox size={16} /> Разобрать входящие</NavLink></div>
                  {(() => { const list = tasks.filter((t) => !taskSearch || `${t.title} ${t.note}`.toLocaleLowerCase("ru").includes(taskSearch.toLocaleLowerCase("ru"))).filter((t) => {
                    if (taskView === "inbox") return !t.deletedAt && t.status === "active" && !t.scheduledDate && !t.someday;
                    if (taskView === "today") return !t.deletedAt && t.status === "active" && t.scheduledDate === dayKey;
                    if (taskView === "upcoming") return !t.deletedAt && t.status === "active" && !!t.scheduledDate && t.scheduledDate > dayKey;
                    if (taskView === "someday") return !t.deletedAt && t.status === "active" && t.someday;
                    if (taskView === "completed") return !t.deletedAt && t.status === "completed";
                    if (taskView === "archive") return !t.deletedAt && t.status === "archived";
                    if (taskView === "trash") return !!t.deletedAt;
                    return !t.deletedAt && t.status === "active";
                  }).sort((a,b) => a.order-b.order); return list.length ? rows(list, taskView === "trash" ? "trash" : taskView === "archive" ? "archive" : taskView === "inbox" ? "inbox" : taskView === "today" ? "today" : "all") : <div className="empty-state compact"><h2>Здесь пока пусто</h2><p>Можно добавить дело или выбрать другой список.</p></div>; })()}
                  <section className="section" hidden={taskView !== "all" && taskView !== "trash"}>
                    <div className="section-head">
                      <h2>Корзина</h2>
                      <span>{tasks.filter((t) => t.deletedAt).length}</span>
                    </div>
                    {tasks.some((t) => t.deletedAt) ? (
                      tasks
                        .filter((t) => t.deletedAt)
                        .map((t) => (
                          <div className="trash-row" key={t.id}>
                            <span>{t.title}</span>
                            <button
                              className="icon-button"
                              aria-label={`Восстановить ${t.title}`}
                              onClick={async () => {
                                await taskRepository.restore(t.id);
                                setToast("Задача восстановлена");
                              }}
                            >
                              <ArchiveRestore />
                            </button>
                          </div>
                        ))
                    ) : (
                      <div className="quiet-empty">Корзина пуста</div>
                    )}
                  </section>
                </>
              }
            />
            <Route path="/plan" element={<PlanPage />} />
            <Route path="/habits" element={<HabitPage />} />
            <Route path="/focus" element={<FocusPage />} />
            <Route path="/overview" element={<ReviewPage />} />
            <Route
              path="/settings"
              element={
                <>
                  <div className="page-heading">
                    <div>
                      <p className="eyebrow">Хранение и внешний вид</p>
                      <h1>Настройки</h1>
                    </div>
                  </div>
                  <div className="settings-card">
                    <h2>Внешний вид</h2>
                    <label>
                      Тема
                      <select
                        value={theme}
                        onChange={(e) => {
                          const value = e.target.value as typeof theme;
                          settingsTouched.current = true;
                          setSettings((current) => ({ ...current, theme: value }));
                          void settingsRepository.update({ theme: value });
                        }}
                      >
                        <option value="system">Как в системе</option>
                        <option value="light">Светлая</option>
                        <option value="dark">Тёмная</option>
                      </select>
                    </label>
                    <label>
                      Размер текста
                      <select
                        value={textSize}
                        onChange={(e) => {
                          const value = e.target.value as typeof textSize;
                          settingsTouched.current = true;
                          setSettings((current) => ({ ...current, textSize: value }));
                          void settingsRepository.update({ textSize: value });
                        }}
                      >
                        <option value="normal">Обычный</option>
                        <option value="large">Крупный</option>
                        <option value="very-large">Очень крупный</option>
                      </select>
                    </label>
                  </div>
                  <div className="settings-card notification-settings">
                    <h2>Уведомления</h2>
                    <p>Категории настраиваются отдельно. Android планирует системные сигналы независимо от открытого экрана приложения.</p>
                    <label className="settings-toggle"><input type="checkbox" checked={notificationPreferences.tasks} onChange={(e) => void updateNotificationPreferences({ tasks: e.target.checked })} />Напоминания о делах</label>
                    <label className="settings-toggle"><input type="checkbox" checked={notificationPreferences.habits} onChange={(e) => void updateNotificationPreferences({ habits: e.target.checked })} />Напоминания о привычках</label>
                    <label className="settings-toggle"><input type="checkbox" checked={notificationPreferences.focus} onChange={(e) => void updateNotificationPreferences({ focus: e.target.checked })} />Завершение фокуса</label>
                    <div className="notification-schedule"><label className="settings-toggle"><input type="checkbox" checked={notificationPreferences.morning} onChange={(e) => void updateNotificationPreferences({ morning: e.target.checked })} />Утреннее планирование</label><label>Время<input type="time" value={notificationPreferences.morningTime} onChange={(e) => void updateNotificationPreferences({ morningTime: e.target.value })} /></label></div>
                    <div className="notification-schedule"><label className="settings-toggle"><input type="checkbox" checked={notificationPreferences.evening} onChange={(e) => void updateNotificationPreferences({ evening: e.target.checked })} />Вечернее завершение</label><label>Время<input type="time" value={notificationPreferences.eveningTime} onChange={(e) => void updateNotificationPreferences({ eveningTime: e.target.value })} /></label></div>
                    <div className="notification-schedule"><label className="settings-toggle"><input type="checkbox" checked={notificationPreferences.weekly} onChange={(e) => void updateNotificationPreferences({ weekly: e.target.checked })} />Недельный обзор</label><label>День<select value={notificationPreferences.weeklyDay} onChange={(e) => void updateNotificationPreferences({ weeklyDay: Number(e.target.value) })}><option value={1}>Понедельник</option><option value={2}>Вторник</option><option value={3}>Среда</option><option value={4}>Четверг</option><option value={5}>Пятница</option><option value={6}>Суббота</option><option value={0}>Воскресенье</option></select></label><label>Время<input type="time" value={notificationPreferences.weeklyTime} onChange={(e) => void updateNotificationPreferences({ weeklyTime: e.target.value })} /></label></div>
                    {notificationMessage && <p role="status">{notificationMessage}</p>}
                    {notificationRuntime && <div className="notification-runtime" aria-label="Состояние уведомлений Android">
                      <p>Разрешение Android: <strong>{notificationRuntime.display === "granted" ? "разрешено" : "не разрешено"}</strong></p>
                      <p>Точные сигналы Focus: <strong>{notificationRuntime.exactAlarm === "granted" ? "разрешены" : "не разрешены"}</strong></p>
                      {notificationRuntime.exactAlarm !== "granted" && <button className="secondary-button" type="button" onClick={async () => {
                        await notificationService.openExactAlarmSettings();
                        setNotificationRuntime(await notificationService.runtimeStatus());
                      }}>Разрешить точные сигналы Focus</button>}
                    </div>}
                  </div>
                  <div className="settings-card">
                    <h2>Диагностика</h2>
                    <dl>
                      <dt>Версия</dt>
                      <dd>{APP_VERSION}</dd>
                      <dt>Сборка</dt>
                      <dd>{Capacitor.isNativePlatform() ? `Android · ${APP_BUILD}` : "Веб"}</dd>
                      <dt>Схема данных</dt>
                      <dd>{diagnostics.schemaVersion}</dd>
                      <dt>Локальная база</dt>
                      <dd>
                        {diagnostics.databaseReady ? "Готова" : "IndexedDB"}
                      </dd>
                      <dt>Записей задач</dt>
                      <dd>{diagnostics.taskCount}</dd>
                      <dt>Сеть</dt>
                      <dd>{navigator.onLine ? "Подключена" : "Офлайн"}</dd>
                    </dl>
                    <button
                      className="secondary-button"
                      onClick={() =>
                        void navigator.clipboard
                          ?.writeText(
                            JSON.stringify(
                              {
                                app: "Сегодня",
                                version: APP_VERSION,
                                schema: diagnostics.schemaVersion,
                                records: diagnostics.taskCount,
                                online: navigator.onLine,
                                at: new Date().toISOString(),
                              },
                              null,
                              2,
                            ),
                          )
                          .then(() => setToast("Диагностика скопирована"))
                      }
                    >
                      Скопировать диагностику
                    </button>
                  </div>
                  <div className="settings-card">
                    <h2>Обновление приложения</h2>
                    <p>Установленная версия: {APP_VERSION}. Проверь, доступна ли новая версия «Сегодня».</p>
                    <button className="secondary-button" disabled={checkingRelease} onClick={async () => {
                      setCheckingRelease(true); setReleaseError("");
                      try { setReleaseCheck(await updateService.check()); }
                      catch { setReleaseCheck(null); setReleaseError("Не удалось проверить обновление. Проверь подключение и попробуй ещё раз."); }
                      finally { setCheckingRelease(false); }
                    }}>{checkingRelease ? "Проверяем…" : "Проверить обновление"}</button>
                    {releaseError && <p role="status">{releaseError}</p>}
                    {releaseCheck && (releaseCheck.updateAvailable || (!Capacitor.isNativePlatform() && pwaUpdateReady)
                      ? <div role="status"><p>Доступна версия {releaseCheck.release.versionName}. {releaseCheck.release.releaseNotes}</p>{Capacitor.isNativePlatform() ? <button className="primary-button" disabled={installingUpdate} onClick={async () => {
                        setInstallingUpdate(true); setUpdateMessage(""); setReleaseError("");
                        try {
                          const result = await androidUpdater.install(releaseCheck.release.androidApkUrl, releaseCheck.release.androidApkSha256, releaseCheck.release.versionCode, releaseCheck.release.versionName);
                          setUpdateMessage(result.permissionRequired
                            ? "Разреши установку из этого приложения в настройках Android, вернись сюда и нажми «Установить обновление» ещё раз."
                            : "Обновление загружено и проверено. Подтверди установку на системном экране Android.");
                        } catch (error) {
                          setReleaseError(error instanceof Error ? error.message : "Не удалось подготовить обновление Android.");
                        } finally { setInstallingUpdate(false); }
                      }}>{installingUpdate ? "Загружаем и проверяем…" : "Установить обновление"}</button> : <button className="primary-button" disabled={updatingWeb} onClick={async () => {
                        setUpdatingWeb(true); setUpdateMessage(""); setReleaseError("");
                        try { await pwaUpdater.applyUpdate(); }
                        catch (error) { setReleaseError(error instanceof Error ? error.message : "Не удалось обновить веб-версию."); }
                        finally { setUpdatingWeb(false); }
                      }}>{updatingWeb ? "Проверяем новую веб-версию…" : pwaUpdateReady ? "Обновить веб-версию" : "Проверить и обновить веб-версию"}</button>}<p>{Capacitor.isNativePlatform() ? "Android может попросить разрешить установку приложения и подтвердить обновление." : "Страница перезагрузится после загрузки новой версии."}</p>{updateMessage && <p role="status">{updateMessage}</p>}</div>
                      : <p role="status">Установлена актуальная версия {APP_VERSION}.</p>)}
                  </div>
                  <DataBackupCard />
                  <AppLockSettings />
                  <CloudAccountCard />
                  <LegacyImportCard />
                </>
              }
            />
          </Routes></Suspense>
        </div>
      </main>
      <Suspense fallback={null}><GlobalSearchDialog key={searchOpen ? "search-open" : "search-closed"} open={searchOpen} tasks={tasks} onClose={() => setSearchOpen(false)} onSelect={(hit: SearchHit) => {
        setSearchOpen(false);
        if (hit.kind === "task") setEditor({ task: hit.task, date: hit.task.scheduledDate });
        else if (hit.kind === "habit") navigate("/habits");
        else navigate(`/plan?tab=${hit.kind === "goal" ? "goals" : "projects"}`);
      }} /></Suspense>
      <nav className="bottom-nav" aria-label="Навигация">
        {nav}
      </nav>
      {quickAddOpen && <>
        <button className="quick-add-backdrop" aria-label="Закрыть быстрое добавление" onClick={() => setQuickAddOpen(false)} />
        <div className="quick-add-menu" role="menu" aria-label="Что добавить">
          <button role="menuitem" onClick={() => { setQuickAddOpen(false); setEditor({ date: location.pathname === "/" ? localDate() : null }); }}>Дело</button>
          <button role="menuitem" onClick={() => { setQuickAddOpen(false); navigate("/habits"); }}>Привычку</button>
          <button role="menuitem" onClick={() => { setQuickAddOpen(false); navigate("/plan?tab=projects"); }}>Проект</button>
          <button role="menuitem" onClick={() => { setQuickAddOpen(false); navigate("/plan?tab=goals"); }}>Цель</button>
        </div>
      </>}
      <button
        className={`floating-add ${quickAddOpen ? "is-open" : ""}`}
        aria-label={quickAddOpen ? "Закрыть меню добавления" : "Добавить"}
        aria-haspopup="menu"
        aria-expanded={quickAddOpen}
        onClick={() => setQuickAddOpen((open) => !open)}
      >
        <Plus />
      </button>
      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          {undo && (
            <button
              onClick={async () => {
                await undo.run();
                setUndo(null);
                setToast("Действие отменено");
              }}
            >
              <Undo2 size={15} /> Отменить
            </button>
          )}
          <button
            className="toast-close"
            aria-label="Закрыть уведомление"
            onClick={() => {
              setToast("");
              setUndo(null);
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {editor && (
        <TaskEditor
          task={editor.task}
          initialDate={editor.date}
          onClose={() => setEditor(null)}
          onSave={(draft, pendingSteps) => saveTask(draft, editor.task, pendingSteps)}
          onDelete={
            editor.task
              ? () => {
                  void remove(editor.task!);
                  setEditor(null);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

function TaskRow({
  task,
  list,
  onToggle,
  onEdit,
  onDelete,
  onReschedule,
  onSomeday,
  onMove,
  onDropReorder,
  first,
  last,
}: {
  task: Task;
  list: "today" | "inbox" | "all" | "trash" | "archive";
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReschedule: (date: string | null) => void;
  onSomeday: () => void;
  onMove: (direction: "up" | "down") => void;
  onDropReorder: (draggedId: string) => void;
  first: boolean;
  last: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const canReorder = list !== "trash" && task.status === "active";
  return (
    <article
      className={`task-row ${task.status === "completed" ? "is-done" : ""}`}
      draggable={canReorder}
      onDragStart={(event) => {
        if (!canReorder) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", task.id);
      }}
      onDragOver={(event) => {
        if (!canReorder || !event.dataTransfer.types.includes("text/plain")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDrop={(event) => {
        if (!canReorder) return;
        event.preventDefault();
        const draggedId = event.dataTransfer.getData("text/plain");
        if (draggedId) onDropReorder(draggedId);
      }}
    >
      <button
        className={`task-check ${task.status === "completed" ? "checked" : ""}`}
        aria-label={
          task.status === "completed"
            ? `Вернуть ${task.title}`
            : `Выполнить ${task.title}`
        }
        onClick={onToggle}
      >
        {task.status === "completed" ? (
          <Check size={16} />
        ) : (
          <Circle size={19} />
        )}
      </button>
      <button className="task-title-button" onClick={onEdit}>
        <span className="task-title">{task.title}</span>
        {task.note && <span className="task-note-preview">{task.note}</span>}
        <span className="task-meta">
          {task.scheduledDate && list !== "today" && (
            <span>
              <CalendarDays size={13} />
              {task.scheduledDate === localDate()
                ? "Сегодня"
                : formatLocalDate(task.scheduledDate, "d MMM yyyy")}
            </span>
          )}
          {task.deadline && (
            <span className={task.deadline < localDate() ? "overdue" : ""}>
              <Clock3 size={13} />
              Дедлайн {task.deadline}
            </span>
          )}
          {task.estimatedMinutes && <span>{task.estimatedMinutes} мин</span>}
          {task.priority !== "none" && (
            <span className="priority-label">
              {task.priority === "high"
                ? "Высокий"
                : task.priority === "medium"
                  ? "Средний"
                  : "Низкий"}{" "}
              приоритет
            </span>
          )}
        </span>
      </button>
      <div className="task-actions">
        {list !== "trash" && task.status === "active" && <a className="icon-button" aria-label={`Начать фокус: ${task.title}`} title="Начать фокус" href={`/focus?task=${encodeURIComponent(task.id)}`}><Play size={16} /></a>}
        {list !== "trash" && (
          <button
            className={`highlight-button ${task.isDailyHighlight ? "active" : ""}`}
            aria-label={
              task.isDailyHighlight ? "Убрать из главного" : "Пометить главным"
            }
            title={
              task.isDailyHighlight ? "Убрать из главного" : "Главное сегодня"
            }
            onClick={() =>
              void taskRepository
                .update(task.id, { isDailyHighlight: !task.isDailyHighlight })
                .then(() => window.dispatchEvent(new Event("focus")))
            }
          >
            <Star
              size={17}
              fill={task.isDailyHighlight ? "currentColor" : "none"}
            />
          </button>
        )}
        <div className="menu-wrap">
          <button
            className="icon-button menu-trigger"
            aria-expanded={menu}
            aria-label={`Действия: ${task.title}`}
            onClick={() => setMenu(!menu)}
          >
            ⋯
          </button>
          {menu && (
            <div className="task-menu">
              <button
                onClick={() => {
                  onEdit();
                  setMenu(false);
                }}
              >
                Изменить
              </button>
              {list === "inbox" && (
                <button
                  onClick={() => {
                    onReschedule(localDate());
                    setMenu(false);
                  }}
                >
                  На сегодня
                </button>
              )}
              {list === "inbox" && (
                <button
                  onClick={() => {
                    const d = prompt("Дата (ГГГГ-ММ-ДД)");
                    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) onReschedule(d);
                    setMenu(false);
                  }}
                >
                  Выбрать дату…
                </button>
              )}
              {list === "today" && (
                <button
                  onClick={() => {
                    onReschedule(null);
                    setMenu(false);
                  }}
                >
                  Во входящие
                </button>
              )}
              {list !== "trash" && task.status === "active" && <button onClick={() => { onSomeday(); setMenu(false); }}>{task.someday ? "Вернуть во входящие" : "Когда-нибудь"}</button>}
              {list !== "trash" && task.status !== "archived" && <button onClick={() => { void taskRepository.updateStatus(task.id, "archived").then(() => window.dispatchEvent(new Event("focus"))); setMenu(false); }}>В архив</button>}
              {list === "archive" && <button onClick={() => { void taskRepository.updateStatus(task.id, "active").then(() => window.dispatchEvent(new Event("focus"))); setMenu(false); }}>Вернуть из архива</button>}
              {list !== "trash" && <button onClick={() => { void taskRepository.duplicate(task.id).then(() => window.dispatchEvent(new Event("focus"))); setMenu(false); }}><Copy size={14} /> Дублировать</button>}
              <div className="menu-reorder">
                <button
                  disabled={first}
                  aria-label="Переместить выше"
                  onClick={() => onMove("up")}
                >
                  <ChevronUp size={16} />
                </button>
                <button
                  disabled={last}
                  aria-label="Переместить ниже"
                  onClick={() => onMove("down")}
                >
                  <ChevronDown size={16} />
                </button>
              </div>
              {list !== "trash" && <button
                className="danger-menu"
                onClick={() => {
                  onDelete();
                  setMenu(false);
                }}
              >
                <Trash2 size={14} /> Удалить
              </button>}
              {list === "trash" && <button onClick={() => { onDelete(); setMenu(false); }}><ArchiveRestore size={14} /> Восстановить</button>}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function TaskEditor({
  task,
  initialDate,
  onClose,
  onSave,
  onDelete,
}: {
  task?: Task;
  initialDate: string | null;
  onClose: () => void;
  onSave: (draft: TaskEditorDraft, pendingSteps: string[]) => Promise<void>;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState<TaskEditorDraft>(
    task
      ? {
          title: task.title,
          note: task.note,
          scheduledDate: task.scheduledDate,
          deadline: task.deadline,
          priority: task.priority,
          isDailyHighlight: task.isDailyHighlight,
          estimatedMinutes: task.estimatedMinutes,
          timeOfDay: task.timeOfDay,
          scheduledTime: task.scheduledTime,
          someday: task.someday,
          projectId: task.projectId,
          goalId: task.goalId,
          areaId: task.areaId,
          recurrenceRule: task.recurrenceRule,
          reminderId: task.reminderId,
          reminderTime: null,
        }
      : blankDraft(initialDate),
  );
  const [steps, setSteps] = useState<TaskStep[]>([]);
  const [referenceData, setReferenceData] = useState<{ projects: Awaited<ReturnType<typeof planningRepository.projects>>; goals: Awaited<ReturnType<typeof planningRepository.goals>>; areas: Awaited<ReturnType<typeof planningRepository.areas>> }>({ projects: [], goals: [], areas: [] });
  const [newStep, setNewStep] = useState("");
  const [pendingSteps, setPendingSteps] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void Promise.all([planningRepository.projects(), planningRepository.goals(), planningRepository.areas()]).then(([projects, goals, areas]) => setReferenceData({ projects: projects.filter((item) => !item.deletedAt), goals: goals.filter((item) => !item.deletedAt), areas: areas.filter((item) => !item.deletedAt) }));
    if (task) void taskStepRepository.list(task.id).then(setSteps);
    if (task?.reminderId) void reminderRepository.get(task.reminderId).then((reminder) => {
      if (reminder?.schedule.kind === "at") {
        const date = new Date(reminder.schedule.at);
        setDraft((current) => ({ ...current, reminderTime: `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}` }));
      }
    });
  }, [task]);
  const set = <K extends keyof TaskEditorDraft>(key: K, value: TaskEditorDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const projectChoices = referenceData.projects.filter((item) => item.status === "active" || item.id === draft.projectId);
  const goalChoices = referenceData.goals.filter((item) => item.status === "active" || item.id === draft.goalId);
  const areaChoices = referenceData.areas.filter((item) => !item.archived || item.id === draft.areaId);
  const missingProject = draft.projectId && !referenceData.projects.some((item) => item.id === draft.projectId) ? draft.projectId : null;
  const missingGoal = draft.goalId && !referenceData.goals.some((item) => item.id === draft.goalId) ? draft.goalId : null;
  const missingArea = draft.areaId && !referenceData.areas.some((item) => item.id === draft.areaId) ? draft.areaId : null;
  const projectLabel = (item: (typeof referenceData.projects)[number]) => item.status === "active" ? item.title : `${item.title} · ${item.status === "completed" ? "завершён" : item.status === "archived" ? "в архиве" : "на паузе"}`;
  const goalLabel = (item: (typeof referenceData.goals)[number]) => item.status === "active" ? item.title : `${item.title} · ${item.status === "archived" ? "в архиве" : item.status === "paused" ? "на паузе" : item.status === "achieved" ? "достигнута" : "завершена"}`;
  const addStep = async () => {
    const title = newStep.trim();
    if (!title) return;
    if (task) {
      await taskStepRepository.create(task.id, title);
      setSteps(await taskStepRepository.list(task.id));
    } else {
      setPendingSteps((current) => [...current, title]);
    }
    setNewStep("");
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim() || saving) return;
    setSaving(true);
    try {
      await onSave(draft, pendingSteps);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        className="task-editor"
        onSubmit={submit}
        aria-label={task ? "Изменить задачу" : "Новая задача"}
      >
        <div className="editor-heading">
          <div>
            <p className="eyebrow">{task ? "Задача" : "Быстрая запись"}</p>
            <h2>{task ? "Изменить дело" : "Новое дело"}</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <X />
          </button>
        </div>
        <label className="field-label">
          Название
          <input
            autoFocus
            value={draft.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder="Что нужно сделать?"
            required
          />
        </label>
        <label className="field-label">
          Заметка
          <textarea
            value={draft.note}
            onChange={(e) => set("note", e.target.value)}
            rows={3}
            placeholder="Подробности, если пригодятся"
          />
        </label>
        <div className="field-grid">
          <label className="field-label">
            Дата
            <input
              type="date"
              value={draft.scheduledDate ?? ""}
              onChange={(e) => setDraft((current) => ({ ...current, scheduledDate: e.target.value || null, someday: e.target.value ? false : current.someday }))}
            />
          </label>
          <label className="field-label">
            Дедлайн
            <input
              type="date"
              value={draft.deadline ?? ""}
              onChange={(e) => set("deadline", e.target.value || null)}
            />
          </label>
          <label className="field-label">
            Проект
            <select value={draft.projectId ?? ""} onChange={(e) => set("projectId", e.target.value || null)}><option value="">Без проекта</option>{missingProject && <option value={missingProject}>Связанный проект не найден</option>}{projectChoices.map((item) => <option value={item.id} key={item.id}>{projectLabel(item)}</option>)}</select>
          </label>
          <label className="field-label">
            Цель
            <select value={draft.goalId ?? ""} onChange={(e) => set("goalId", e.target.value || null)}><option value="">Без цели</option>{missingGoal && <option value={missingGoal}>Связанная цель не найдена</option>}{goalChoices.map((item) => <option value={item.id} key={item.id}>{goalLabel(item)}</option>)}</select>
          </label>
          <label className="field-label">
            Сфера
            <select value={draft.areaId ?? ""} onChange={(e) => set("areaId", e.target.value || null)}><option value="">Без сферы</option>{missingArea && <option value={missingArea}>Связанная сфера не найдена</option>}{areaChoices.map((item) => <option value={item.id} key={item.id}>{item.archived ? `${item.title} · в архиве` : item.title}</option>)}</select>
          </label>
          <label className="field-label">
            Время
            <input type="time" value={draft.scheduledTime ?? ""} onChange={(e) => set("scheduledTime", e.target.value || null)} />
          </label>
          <label className="field-label">
            Напоминание
            <input type="time" aria-label="Время напоминания" value={draft.reminderTime ?? ""} onChange={(e) => set("reminderTime", e.target.value || null)} />
          </label>
          <label className="field-label">
            Часть дня
            <select value={draft.timeOfDay ?? ""} onChange={(e) => set("timeOfDay", (e.target.value || null) as TaskDraft["timeOfDay"])}>
              <option value="">Не задана</option><option value="morning">Утро</option><option value="day">День</option><option value="evening">Вечер</option>
            </select>
          </label>
          <label className="field-label">
            Приоритет
            <select
              value={draft.priority}
              onChange={(e) =>
                set("priority", e.target.value as TaskDraft["priority"])
              }
            >
              <option value="none">Нет</option>
              <option value="low">Низкий</option>
              <option value="medium">Средний</option>
              <option value="high">Высокий</option>
            </select>
          </label>
          <label className="field-label">
            Длительность, мин
            <input
              type="number"
              min="1"
              value={draft.estimatedMinutes ?? ""}
              onChange={(e) =>
                set(
                  "estimatedMinutes",
                  e.target.value ? Number(e.target.value) : null,
                )
              }
            />
          </label>
          <label className="field-label">
            Повтор
            <select value={draft.recurrenceRule?.frequency ?? ""} onChange={(e) => set("recurrenceRule", e.target.value ? { frequency: e.target.value as NonNullable<TaskDraft["recurrenceRule"]>["frequency"], interval: 1, weekdays: [], endDate: null, afterCompletion: false } : null)}>
              <option value="">Не повторять</option><option value="daily">Ежедневно</option><option value="weekly">Еженедельно</option><option value="monthly">Ежемесячно</option><option value="yearly">Ежегодно</option><option value="custom">Свои дни / интервал</option>
            </select>
          </label>
        </div>
        {draft.recurrenceRule && <div className="recurrence-options" aria-label="Параметры повтора">
          <label className="field-label">
            Повторять каждые
            <div className="recurrence-interval"><input type="number" min="1" max="365" value={draft.recurrenceRule.interval} onChange={(e) => set("recurrenceRule", { ...draft.recurrenceRule!, interval: Math.max(1, Number(e.target.value) || 1) })} /><span>{draft.recurrenceRule.frequency === "weekly" || draft.recurrenceRule.frequency === "custom" && draft.recurrenceRule.weekdays.length ? "нед." : draft.recurrenceRule.frequency === "monthly" ? "мес." : draft.recurrenceRule.frequency === "yearly" ? "лет" : "дн."}</span></div>
          </label>
          {(draft.recurrenceRule.frequency === "weekly" || draft.recurrenceRule.frequency === "custom") && <fieldset className="recurrence-weekdays">
            <legend>Дни недели</legend>
            {[ ["Пн", 1], ["Вт", 2], ["Ср", 3], ["Чт", 4], ["Пт", 5], ["Сб", 6], ["Вс", 0] ].map(([label, weekday]) => <label key={weekday}><input type="checkbox" checked={draft.recurrenceRule!.weekdays.includes(Number(weekday))} onChange={(e) => set("recurrenceRule", { ...draft.recurrenceRule!, weekdays: e.target.checked ? [...draft.recurrenceRule!.weekdays, Number(weekday)] : draft.recurrenceRule!.weekdays.filter((day) => day !== Number(weekday)) })} /><span>{label}</span></label>)}
          </fieldset>}
          <label className="field-label">Повторять до<input type="date" value={draft.recurrenceRule.endDate ?? ""} onChange={(e) => set("recurrenceRule", { ...draft.recurrenceRule!, endDate: e.target.value ? e.target.value as NonNullable<TaskDraft["recurrenceRule"]>["endDate"] : null })} /></label>
          <label className="highlight-choice"><input type="checkbox" checked={draft.recurrenceRule.afterCompletion} onChange={(e) => set("recurrenceRule", { ...draft.recurrenceRule!, afterCompletion: e.target.checked })} /> Отсчитывать интервал после выполнения</label>
          {(draft.recurrenceRule.frequency === "weekly" || draft.recurrenceRule.frequency === "custom") && draft.recurrenceRule.weekdays.length === 0 && <p className="quiet-empty">Если дни недели не выбраны, повтор идёт от исходной даты.</p>}
        </div>}
        <label className="highlight-choice"><input type="checkbox" checked={draft.someday} onChange={(e) => setDraft((current) => ({ ...current, someday: e.target.checked, scheduledDate: e.target.checked ? null : current.scheduledDate }))} /> Когда-нибудь</label>
        <label className="highlight-choice">
          <input
            type="checkbox"
            checked={draft.isDailyHighlight}
            onChange={(e) => set("isDailyHighlight", e.target.checked)}
          />
          <Star size={17} /> Главное сегодня
        </label>
        <div className="steps-editor">
          <h3>Шаги</h3>
          {steps.map((s) => (
            <div className="step-item" key={s.id}>
              <input
                type="checkbox"
                checked={s.completed}
                aria-label={`Шаг ${s.title}`}
                onChange={() =>
                  void taskStepRepository
                    .toggle(s.id)
                    .then(() =>
                      taskStepRepository.list(task!.id).then(setSteps),
                    )
                }
              />
              <span className={s.completed ? "step-done" : ""}>{s.title}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={`Удалить шаг ${s.title}`}
                onClick={() =>
                  void taskStepRepository
                    .remove(s.id)
                    .then(() =>
                      taskStepRepository.list(task!.id).then(setSteps),
                    )
                }
              >
                <X size={16} />
              </button>
            </div>
          ))}
          {!task && pendingSteps.map((title, index) => (
            <div className="step-item pending-step" key={`${title}-${index}`}>
              <span className="pending-step-marker" aria-hidden="true">○</span>
              <span>{title}</span>
              <button type="button" className="icon-button" aria-label={`Удалить новый шаг ${title}`} onClick={() => setPendingSteps((current) => current.filter((_, itemIndex) => itemIndex !== index))}><X size={16} /></button>
            </div>
          ))}
          <div className="step-add">
            <input
              value={newStep}
              onChange={(e) => setNewStep(e.target.value)}
              placeholder="Добавить шаг"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void addStep();
                }
              }}
            />
            <button
              className="secondary-button"
              type="button"
              disabled={!newStep.trim()}
              onClick={() => void addStep()}
            >
              <Plus size={16} />
            </button>
          </div>
        </div>
        <div className="editor-footer">
          {onDelete && (
            <button className="delete-button" type="button" onClick={onDelete}>
              <Trash2 size={16} /> Удалить
            </button>
          )}
          <span />
          <button className="secondary-button" type="button" onClick={onClose}>
            Отмена
          </button>
          <button className="primary-button" type="submit" disabled={saving || !draft.title.trim()}>
            <Check size={17} /> {saving ? "Сохраняем…" : "Сохранить"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppLockGuard><AppShell /></AppLockGuard>
    </BrowserRouter>
  );
}
