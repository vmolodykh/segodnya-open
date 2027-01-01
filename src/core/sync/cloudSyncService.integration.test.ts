import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, type Firestore } from "firebase/firestore";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { database } from "../database/database";
import { taskRepository } from "../../features/tasks/data/taskRepository";
import type { Task } from "../../features/tasks/domain/task";

const emulator = vi.hoisted(() => ({ firestore: null as unknown, native: false, appStateListener: null as ((state: { isActive: boolean }) => void) | null }));
vi.mock("../platform/firebaseCore", () => ({ firebaseAuth: { currentUser: { uid: "alice" } } }));
vi.mock("../platform/firebaseFirestore", () => ({ get firestore() { return emulator.firestore; } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => emulator.native } }));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn((_event: "appStateChange", listener: (state: { isActive: boolean }) => void) => {
  emulator.appStateListener = listener;
  return Promise.resolve({ remove: vi.fn() });
}) } }));
vi.mock("./authService", () => ({
  authService: {
    subscribe(listener: (user: { uid: string } | null) => void) {
      listener({ uid: "alice" });
      return () => undefined;
    },
  },
}));

let environment: RulesTestEnvironment;
let firestore: Firestore;
let service: typeof import("./cloudSyncService").cloudSyncService;
let stop: (() => void) | undefined;

async function waitFor(check: () => Promise<boolean>, message: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 40));
  }
  throw new Error(message);
}

async function resetLocal(): Promise<void> {
  await Promise.all([
    database.tasks.clear(), database.steps.clear(), database.habits.clear(),
    database.habitEntries.clear(), database.focusSessions.clear(), database.projects.clear(),
    database.goals.clear(), database.areas.clear(), database.dailyPlans.clear(),
    database.weeklyPlans.clear(), database.weeklyOutcomes.clear(), database.reviews.clear(),
    database.reminders.clear(), database.syncOperations.clear(),
  ]);
}

function taskData(overrides: Partial<Task>): Task {
  const timestamp = new Date().toISOString();
  return {
    id: "remote-task", title: "Задача из облака", note: "", status: "active",
    scheduledDate: null, timeOfDay: null, scheduledTime: null, someday: false,
    deadline: null, priority: "none", isDailyHighlight: false, estimatedMinutes: null,
    projectId: null, goalId: null, areaId: null, recurrenceRule: null, recurrenceSourceId: null,
    reminderId: null, userId: "alice", deviceId: "device-cloud", order: Date.now(),
    createdAt: timestamp, updatedAt: timestamp, completedAt: null, rescheduleCount: 0,
    lastRescheduledAt: null, deletedAt: null, version: 1, ...overrides,
  };
}

beforeAll(async () => {
  environment = await initializeTestEnvironment({ projectId: "demo-segodnya-rules" });
  firestore = environment.authenticatedContext("alice").firestore() as unknown as Firestore;
  emulator.firestore = firestore;
  service = (await import("./cloudSyncService")).cloudSyncService;
});

afterAll(async () => {
  stop?.();
  await resetLocal();
  await environment?.cleanup();
});

describe("cloud sync engine against Firestore Emulator", () => {
  it("keeps local data intact and refuses to upload another account's records", async () => {
    await environment.clearFirestore();
    await resetLocal();
    const wasOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    try {
      const local = await taskRepository.create({
        title: "Локальная запись без аккаунта", note: "Сохранить при отказе", scheduledDate: null, deadline: null,
        priority: "none", isDailyHighlight: false, estimatedMinutes: null,
      });
      const otherAccount = await taskRepository.create({
        title: "Данные другого аккаунта", note: "Не загружать Alice", scheduledDate: null, deadline: null,
        priority: "none", isDailyHighlight: false, estimatedMinutes: null,
      });
      await database.tasks.update(otherAccount.id, { userId: "bob" });
      const localBefore = await database.tasks.get(local.id);
      const otherBefore = await database.tasks.get(otherAccount.id);
      const queueBefore = await database.syncOperations.toArray();

      stop = service.start();
      await waitFor(async () => (await service.diagnostics()).state === "error", "Смена аккаунта не показала блокировку синхронизации");

      expect(await database.tasks.get(local.id)).toEqual(localBefore);
      expect(await database.tasks.get(otherAccount.id)).toEqual(otherBefore);
      expect(await database.syncOperations.toArray()).toEqual(queueBefore);
      expect((await service.diagnostics()).error).toContain("другого аккаунта");
    expect((await getDoc(doc(firestore, "users", "alice", "tasks", local.id))).exists()).toBe(false);
    expect((await getDoc(doc(firestore, "users", "alice", "tasks", otherAccount.id))).exists()).toBe(false);
    } finally {
      stop?.();
      stop = undefined;
      Object.defineProperty(navigator, "onLine", { configurable: true, value: wasOnline });
      await resetLocal();
    }
  });

  it("flushes the durable queue when Android resumes without an online event", async () => {
    await environment.clearFirestore();
    await resetLocal();
    const wasOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    emulator.native = true;
    emulator.appStateListener = null;
    try {
      const local = await taskRepository.create({
        title: "Отправить после возврата приложения", note: "", scheduledDate: null, deadline: null,
        priority: "none", isDailyHighlight: false, estimatedMinutes: null,
      });
      stop = service.start();
      await waitFor(async () => Boolean(await database.syncOperations.get(`task:${local.id}`)), "Изменение не попало в локальную очередь");
      await waitFor(async () => emulator.appStateListener !== null, "Слушатель возврата Android не установлен");
      const remoteRef = doc(firestore, "users", "alice", "tasks", local.id);
      expect((await getDoc(remoteRef)).exists()).toBe(false);

      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      const resumeListener = Reflect.get(emulator, "appStateListener") as ((state: { isActive: boolean }) => void) | null;
      if (!resumeListener) throw new Error("Слушатель возврата Android не установлен");
      resumeListener({ isActive: false });
      expect((await getDoc(remoteRef)).exists()).toBe(false);
      resumeListener({ isActive: true });
      await waitFor(async () => (await getDoc(remoteRef)).exists(), "При возврате Android в приложение очередь не отправилась");
      expect(await database.syncOperations.get(`task:${local.id}`)).toBeUndefined();
    } finally {
      stop?.();
      stop = undefined;
      emulator.native = false;
      emulator.appStateListener = null;
      Object.defineProperty(navigator, "onLine", { configurable: true, value: wasOnline });
      await resetLocal();
    }
  });

  it("syncs task deletion to Trash and restores it from the cloud", async () => {
    await environment.clearFirestore();
    await resetLocal();
    const wasOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    try {
      const task = await taskRepository.create({
        title: "Удалить и восстановить через синхронизацию", note: "", scheduledDate: null, deadline: null,
        priority: "none", isDailyHighlight: false, estimatedMinutes: null,
      });
      const remoteRef = doc(firestore, "users", "alice", "tasks", task.id);
      stop = service.start();
      await waitFor(async () => (await getDoc(remoteRef)).exists(), "Новая задача не загрузилась в облако");

      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      await taskRepository.softDelete(task.id);
      expect((await getDoc(remoteRef)).data()?.deletedAt).toBeNull();
      expect((await database.syncOperations.get(`task:${task.id}`))?.operation).toBe("DELETE");

      stop?.();
      stop = undefined;
      stop = service.start();
      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      window.dispatchEvent(new Event("online"));
      await waitFor(async () => typeof (await getDoc(remoteRef)).data()?.deletedAt === "string", "Удаление задачи не синхронизировалось как перемещение в корзину");

      await taskRepository.restore(task.id);
      await waitFor(async () => (await getDoc(remoteRef)).data()?.deletedAt === null, "Восстановление задачи из корзины не синхронизировалось");
      await waitFor(async () => (await database.syncOperations.count()) === 0, "После восстановления остались ожидающие операции");
      expect((await database.tasks.get(task.id))?.deletedAt).toBeNull();
    } finally {
      stop?.();
      stop = undefined;
      Object.defineProperty(navigator, "onLine", { configurable: true, value: wasOnline });
      await resetLocal();
    }
  });

  it("uploads every supported entity type, including habit history and Focus sessions", async () => {
    await environment.clearFirestore();
    await resetLocal();
    const timestamp = new Date().toISOString();
    const metadata = (id: string) => ({
      id, userId: null, deviceId: null, createdAt: timestamp, updatedAt: timestamp,
      deletedAt: null, version: 1,
    });

    await database.steps.put({ ...metadata("step-sync"), taskId: "task-sync", title: "Шаг", completed: false, order: 1 });
    await database.habits.put({
      ...metadata("habit-sync"), title: "Прогулка", description: "", type: "boolean", targetValue: 1, unit: "раз",
      schedule: { mode: "daily" }, scheduleHistory: [], goalId: null, areaId: null, status: "active",
      pausedUntil: null, timeOfDay: null, order: 1,
    });
    await database.habitEntries.put({
      ...metadata("entry-sync"), habitId: "habit-sync", localDate: "2026-09-29", value: 1,
      status: "completed", note: "Отмечено на телефоне",
    });
    await database.focusSessions.put({
      ...metadata("focus-sync"), phase: "focus", taskId: "task-sync", habitId: "habit-sync", mode: "pomodoro25",
      plannedSeconds: 1500, focusedSeconds: 1500, pausedSeconds: 0, startedAt: timestamp, endedAt: timestamp,
      completedNaturally: true, pausedAt: null,
    });
    await database.projects.put({
      ...metadata("project-sync"), title: "Проект", description: "", goalId: null, areaId: null,
      status: "active", deadline: null, completedAt: null,
    });
    await database.goals.put({
      ...metadata("goal-sync"), title: "Цель", desiredOutcome: "", why: "", areaId: null,
      targetDate: null, status: "active", progressState: "not_started",
    });
    await database.areas.put({ ...metadata("area-sync"), title: "Сфера", icon: "circle", order: 1, archived: false });
    await database.dailyPlans.put({
      ...metadata("daily-sync"), localDate: "2026-09-29", highlightTaskIds: [], startedAt: null, closedAt: null, note: "",
    });
    await database.weeklyPlans.put({
      ...metadata("weekly-sync"), weekStartDate: "2026-09-28", note: "", reviewedAt: null,
    });
    await database.weeklyOutcomes.put({
      ...metadata("outcome-sync"), weeklyPlanId: "weekly-sync", title: "Результат", goalId: "goal-sync",
      projectId: "project-sync", status: "active", order: 1,
    });
    await database.reviews.put({
      ...metadata("review-sync"), type: "daily", periodKey: "2026-09-29", note: "Итог", completedAt: timestamp,
    });
    await database.reminders.put({
      ...metadata("reminder-sync"), entityType: "habit", entityId: "habit-sync",
      schedule: { kind: "localTime", time: "09:00", days: [1, 2, 3, 4, 5, 6, 0] }, enabled: true,
    });

    const remoteEntities = [
      ["taskSteps", "step-sync"], ["habits", "habit-sync"], ["habitEntries", "entry-sync"],
      ["focusSessions", "focus-sync"], ["projects", "project-sync"], ["goals", "goal-sync"],
      ["areas", "area-sync"], ["dailyPlans", "daily-sync"], ["weeklyPlans", "weekly-sync"],
      ["weeklyOutcomes", "outcome-sync"], ["reviews", "review-sync"], ["reminders", "reminder-sync"],
    ] as const;

    const wasOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    try {
      stop = service.start();
      await waitFor(async () => {
        for (const [collectionName, id] of remoteEntities) {
          if (!(await getDoc(doc(firestore, "users", "alice", collectionName, id))).exists()) return false;
        }
        return true;
      }, "Не все типы данных отправились в облако");
      expect(await database.syncOperations.count()).toBe(0);
      expect((await getDoc(doc(firestore, "users", "alice", "habitEntries", "entry-sync"))).data()?.note).toBe("Отмечено на телефоне");
      expect((await getDoc(doc(firestore, "users", "alice", "focusSessions", "focus-sync"))).data()?.focusedSeconds).toBe(1500);

      const remoteEntryRef = doc(firestore, "users", "alice", "habitEntries", "entry-sync");
      const remoteEntry = (await getDoc(remoteEntryRef)).data();
      if (!remoteEntry) throw new Error("Отметка привычки отсутствует в облаке");
      await setDoc(remoteEntryRef, { ...remoteEntry, note: "Отредактировано на вебе", updatedAt: new Date(Date.now() + 60_000).toISOString(), version: 2 });
      await waitFor(async () => (await database.habitEntries.get("entry-sync"))?.note === "Отредактировано на вебе", "Правка истории привычки не пришла на устройство");

      const remoteFocusRef = doc(firestore, "users", "alice", "focusSessions", "focus-sync");
      const remoteFocus = (await getDoc(remoteFocusRef)).data();
      if (!remoteFocus) throw new Error("Сессия Focus отсутствует в облаке");
      await setDoc(remoteFocusRef, { ...remoteFocus, focusedSeconds: 1470, updatedAt: new Date(Date.now() + 120_000).toISOString(), version: 2 });
      await waitFor(async () => (await database.focusSessions.get("focus-sync"))?.focusedSeconds === 1470, "Правка сессии Focus не пришла на устройство");
    } finally {
      stop?.();
      stop = undefined;
      Object.defineProperty(navigator, "onLine", { configurable: true, value: wasOnline });
      await resetLocal();
    }
  });

  it("uploads durable local changes promptly, adopts remote data and exposes same-field conflicts", async () => {
    await environment.clearFirestore();
    await resetLocal();
    const local = await taskRepository.create({
      title: "Локальная задача", note: "", scheduledDate: null, deadline: null,
      priority: "none", isDailyHighlight: false, estimatedMinutes: null,
    });
    const localDeviceId = (await database.tasks.get(local.id))?.deviceId;
    expect(localDeviceId).toEqual(expect.any(String));

    const wasOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const stopOffline = service.start();
    await waitFor(async () => (await database.syncOperations.get(`task:${local.id}`)) !== undefined, "Офлайн-операция не сохранилась в outbox");
    expect((await getDoc(doc(firestore, "users", "alice", "tasks", local.id))).exists()).toBe(false);
    stopOffline();
    Object.defineProperty(navigator, "onLine", { configurable: true, value: wasOnline });

    const remote = taskData({ id: "remote-task" });
    const remoteRef = doc(firestore, "users", "alice", "tasks", remote.id);
    await setDoc(remoteRef, remote);
    const oldOtherAccountSync = "2020-01-01T00:00:00.000Z";
    localStorage.removeItem("segodnya.sync.last-success:alice");
    localStorage.setItem("segodnya.sync.last-success", oldOtherAccountSync);
    localStorage.setItem("segodnya.sync.last-success:bob", oldOtherAccountSync);
    const accountSyncStatuses: Array<{ state: string; lastSyncAt: string | null }> = [];
    const captureAccountSyncStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ state: string; lastSyncAt: string | null }>).detail;
      if (detail) accountSyncStatuses.push(detail);
    };
    window.addEventListener("segodnya-sync-status", captureAccountSyncStatus);
    const localRef = doc(firestore, "users", "alice", "tasks", local.id);
    try {
      stop = service.start();
      await waitFor(async () => accountSyncStatuses.some((item) => item.state === "syncing"), "Не опубликовано состояние начальной синхронизации");
      expect(accountSyncStatuses.find((item) => item.state === "syncing")?.lastSyncAt).toBeNull();
      await waitFor(async () => (await getDoc(localRef)).exists(), "Сохранённая офлайн-очередь не загрузилась после повторного запуска sync-сервиса");
      expect((await getDoc(localRef)).data()?.deviceId).toBe(localDeviceId);
      await waitFor(async () => (await database.tasks.get(remote.id))?.title === remote.title, "Начальная синхронизация не получила уже существующую облачную задачу");
      await waitFor(async () => (await database.syncOperations.count()) === 0, "Загруженная операция осталась в очереди");
      expect(localStorage.getItem("segodnya.sync.last-success:alice")).toBeTruthy();
      expect(localStorage.getItem("segodnya.sync.last-success")).toBe(oldOtherAccountSync);
      expect(localStorage.getItem("segodnya.sync.last-success:bob")).toBe(oldOtherAccountSync);
    } finally {
      window.removeEventListener("segodnya-sync-status", captureAccountSyncStatus);
    }

    const incomingStates: string[] = [];
    const recordIncomingState = (event: Event) => {
      const state = (event as CustomEvent<{ state: string }>).detail?.state;
      if (state) incomingStates.push(state);
    };
    window.addEventListener("segodnya-sync-status", recordIncomingState);
    try {
      await setDoc(remoteRef, { ...remote, note: "Изменение на втором устройстве", updatedAt: new Date(Date.now() + 60_000).toISOString(), version: 2 });
      await waitFor(async () => (await database.tasks.get(remote.id))?.note === "Изменение на втором устройстве", "Изменение с другого устройства не пришло локально");
      expect(incomingStates).toContain("syncing");
      await waitFor(async () => (await service.diagnostics()).state === "idle", "Статус синхронизации не вернулся в готовое состояние");
    } finally {
      window.removeEventListener("segodnya-sync-status", recordIncomingState);
    }

    await taskRepository.update(local.id, { title: "Правка на устройстве" });
    await setDoc(localRef, { ...remote, ...local, id: local.id, userId: "alice", title: "Правка в облаке", updatedAt: new Date(Date.now() + 1_000).toISOString(), version: local.version + 10 });
    await waitFor(async () => Boolean((await database.syncOperations.get("task:" + local.id))?.conflict), "Конфликт одного поля не был показан пользователю");
    const conflict = (await database.syncOperations.get("task:" + local.id))?.conflict;
    expect(conflict?.fields).toContain("title");
    expect(conflict?.local.title).toBe("Правка на устройстве");
    expect(conflict?.remote.title).toBe("Правка в облаке");

    await service.resolveConflict(`task:${local.id}`, "local");
    await waitFor(async () => {
      const cloud = await getDoc(localRef);
      return cloud.data()?.title === "Правка на устройстве"
        && (await database.syncOperations.get(`task:${local.id}`)) === undefined;
    }, "Выбор локальной версии не отправился в облако или оставил операцию в очереди");
    expect((await database.tasks.get(local.id))?.title).toBe("Правка на устройстве");

    await taskRepository.update(local.id, { title: "Вторая правка на устройстве" });
    await waitFor(async () => (await database.syncOperations.get(`task:${local.id}`)) !== undefined, "Вторая локальная правка не попала в очередь");
    await setDoc(localRef, {
      ...remote,
      ...((await database.tasks.get(local.id)) as Task),
      id: local.id,
      userId: "alice",
      title: "Вторая правка в облаке",
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
      version: local.version + 20,
    });
    await waitFor(async () => Boolean((await database.syncOperations.get(`task:${local.id}`))?.conflict), "Повторный конфликт не появился перед выбором облачной версии");
    await service.resolveConflict(`task:${local.id}`, "remote");
    await waitFor(async () => (await database.syncOperations.get(`task:${local.id}`)) === undefined, "Выбор облачной версии оставил операцию в очереди");
    expect((await database.tasks.get(local.id))?.title).toBe("Вторая правка в облаке");
    expect((await getDoc(localRef)).data()?.title).toBe("Вторая правка в облаке");

    const independent = await taskRepository.create({
      title: "Два независимых изменения", note: "Исходная заметка", scheduledDate: null, deadline: null,
      priority: "none", isDailyHighlight: false, estimatedMinutes: null,
    });
    const independentRef = doc(firestore, "users", "alice", "tasks", independent.id);
    await waitFor(async () => (await getDoc(independentRef)).exists(), "Новая задача не синхронизировалась перед проверкой объединения");
    await taskRepository.update(independent.id, { note: "Заметка с устройства" });
    const remoteIndependent = taskData({
      ...independent,
      id: independent.id,
      userId: "alice",
      title: "Название из облака",
      updatedAt: new Date(Date.now() + 1_000).toISOString(),
      version: independent.version + 10,
    });
    await setDoc(independentRef, remoteIndependent);
    await waitFor(async () => {
      const localAfterMerge = await database.tasks.get(independent.id);
      const remoteAfterMerge = await getDoc(independentRef);
      return localAfterMerge?.title === "Название из облака"
        && localAfterMerge.note === "Заметка с устройства"
        && remoteAfterMerge.data()?.title === "Название из облака"
        && remoteAfterMerge.data()?.note === "Заметка с устройства";
    }, "Изменения разных полей не объединились на обоих устройствах");
    expect(await database.syncOperations.get(`task:${independent.id}`)).toBeUndefined();

    await taskRepository.softDelete(independent.id);
    await waitFor(async () => (await getDoc(independentRef)).data()?.deletedAt != null, "Удаление офлайн не синхронизировалось");
    await taskRepository.restore(independent.id);
    await waitFor(async () => (await getDoc(independentRef)).data()?.deletedAt === null, "Восстановление задачи не синхронизировалось");
  });
});
