import "./noteSaveStatus.css";
import { createAlertPolicyEditor } from "./alertPolicyEditor";
import { quietHoursSchema } from "./alertPolicy";
import { mountFocus } from "./focus";
import { confirmRemoval } from "./confirmRemoval";
import { createNoteEditor, plainNoteDocument, projectPlainText, readFormattedNote } from "./noteEditor";
import type { Database } from "firebase/database";
import { Capacitor } from "@capacitor/core";
import { OrganizerRepository } from "./repository";
import { parseOrganizer, type OrganizerEntity, type OrganizerState } from "./domain";
import { nextOccurrences, scheduleSchema } from "./schedule";
import { nativeNotificationDiagnostics, openExactAlarmSettings, setupOrganizerNotifications } from "./notifications";
import { OrganizerStorage } from "./storage";
import { NotificationControl } from "./notificationControl";
import { mountHabits } from "./habits";
import { mountCalendar, type CalendarTask } from "./calendar";
import { nextCalendarContext } from "./todayCalendarContext";
import "./organizer.css";
import "./density.css";
import "./design114.css";
import "./secondary114.css";
import "./ux116.css";

type Subtask = { id: string; text: string; done: boolean; order: number };
type Task = CalendarTask & { steps?: Array<{ id: string; text: string; children?: Subtask[] }> };
export type TaskBridge = {
  getDeviceId(): string; getActiveUid(): string | null; getState(): { tasks: Task[] };
  getCurrentView(): string;
  switchView(view: string): void; openTask?(id: string | number): void; createTask(title: string, where: string): Task | null;
  show(message: string): void; backup?(reason: string): void; replaceTasks?(tasks: Task[]): void;
};
const query = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const found = document.getElementById(id); if (!found) throw new Error(`Missing ${id}`); return found as T;
};
function button(text: string, action: () => void, label = text): HTMLButtonElement {
  const result = document.createElement("button"); result.type = "button"; result.textContent = text;
  result.className = "account-btn"; result.setAttribute("aria-label", label); result.onclick = action; return result;
}
function option(value: string, label: string): HTMLOptionElement {
  const result = document.createElement("option"); result.value = value; result.textContent = label; return result;
}
function text(tag: string, value: string): HTMLElement { const element = document.createElement(tag); element.textContent = value; return element; }
const active = (item: OrganizerEntity) => !item.deletedAt;

export async function setupOrganizer(database: Database, bridge: TaskBridge, getToken: () => Promise<string | null> = async () => null) {
  const storage = await OrganizerStorage.open();
  const repo = new OrganizerRepository(storage, bridge.getDeviceId(), bridge.getActiveUid());
  const notificationControl = new NotificationControl(localStorage);
  await repo.migrateLocalLegacyNotes();
  let noteId: string | null = null, noteBaseBody = "", reminderId: string | null = null;
  let noteUnsaved = false;

  let categoryFilter = "";
  const main = document.querySelector("main")!;
  const sections = document.createElement("div");
  sections.innerHTML = `
  <section id="notesView" class="view organizer-view"><div class="view-head"><h1>Заметки</h1><div class="screen-actions"><button id="toggleNoteSearch" class="icon-button" title="Поиск заметок" aria-label="Поиск заметок" aria-expanded="false">⌕</button><button id="newNote" class="account-btn icon-create" title="Новая заметка" aria-label="Новая заметка">+</button></div></div>
    <div class="organizer-tools" hidden><input id="noteSearch" class="search" placeholder="Поиск" aria-label="Поиск заметок"></div>
    <div class="notes-workspace"><div id="noteList"></div><section id="noteEditor" class="note-editor" hidden aria-label="Редактор заметки"><header class="note-editor-head"><button id="closeNote" class="account-btn note-close" aria-label="Закрыть заметку" title="Закрыть">×</button><button id="removeNoteTop" class="icon-button danger-action" type="button" aria-label="Удалить заметку" title="Удалить заметку"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg></button><button id="saveNoteTop" class="save-task-top icon-button" type="button" aria-label="Сохранить и закрыть" title="Сохранить и закрыть">Готово</button><button id="toggleNoteFormat" class="icon-button" type="button" aria-expanded="true" aria-label="Панель форматирования" title="Панель форматирования">Aa</button><details class="note-menu" id="noteActions"><summary aria-label="Дополнительные действия" title="Дополнительные действия">⋯</summary><div><button id="copyNote" class="account-btn">Копировать</button><button id="noteToTask" class="account-btn">Создать дело</button><button id="pinNote" class="account-btn">Закрепить</button><button id="removeNoteMenu" class="account-btn danger-action" type="button">Удалить заметку</button></div></details></header><input id="noteTitle" placeholder="Заголовок" aria-label="Заголовок заметки" maxlength="10000"><span id="noteSavedLocally" role="status"></span><div id="noteBodyMount"></div><div id="noteLinks" class="note-links"></div><span id="noteSaveStatus" role="alert" hidden></span><button id="reloadNote" class="account-btn" hidden>Показать обновление с другого устройства</button></section></div>
  </section>
  <section id="remindersView" class="view organizer-view"><div class="view-head"><h1>Напоминания</h1><div class="screen-actions"><button id="toggleReminderSearch" class="icon-button" title="Поиск напоминаний" aria-label="Поиск напоминаний" aria-expanded="false">⌕</button><button id="enableNotifications" class="icon-button" aria-label="Включить уведомления" title="Включить уведомления">🔔</button><button id="newReminder" class="account-btn icon-create" title="Новое напоминание" aria-label="Новое напоминание">+</button></div></div><div class="organizer-tools" hidden><input id="reminderSearch" class="search" placeholder="Поиск напоминаний" aria-label="Поиск напоминаний"></div><p id="notificationStatus" role="status">Уведомления ещё не включены</p><button id="allowExactAlarms" class="account-btn" type="button" hidden>Разрешить точные будильники</button><details class="notification-diagnostics"><summary>Проверить доставку на устройстве</summary><button id="checkNotificationState" class="account-btn" type="button">Обновить состояние</button><p id="notificationDiagnosticState" aria-live="polite"></p></details><form id="reminderForm" class="reminder-editor" hidden><input id="reminderTitle" placeholder="О чём напомнить" aria-label="Название напоминания" required maxlength="10000"><label class="reminder-enable-toggle"><input id="reminderEnabled" type="checkbox"> Напоминание включено</label><div class="organizer-grid"><label>Дата начала<input id="reminderDate" type="date" required></label><fieldset class="time-picker"><legend>Время</legend><div id="reminderTimes"></div><button id="addReminderTime" class="account-btn" type="button">+ Добавить время</button></fieldset><label>Повторение<select id="reminderRepeat"><option value="once">Однократно</option><option value="daily">Ежедневно</option><option value="weekdays">По будням</option><option value="weekly">По дням недели</option><option value="biweekly">Раз в две недели</option><option value="monthly">Ежемесячно</option><option value="yearly">Ежегодно</option><option value="interval">Интервал в днях</option></select></label><label>Часовой пояс<input id="reminderZone" required></label><label id="monthDayField">Число месяца<input id="reminderMonthDay" type="number" min="1" max="31" value="1"><small>Если такого числа нет — в последний день месяца.</small></label><label id="intervalField">Каждые N дней<input id="reminderInterval" type="number" min="1" max="366" value="1"></label></div><fieldset id="reminderWeekdays"><legend>Дни недели</legend></fieldset><div class="organizer-actions"><button class="account-btn" type="submit">Сохранить</button><button id="cancelReminderEdit" class="account-btn" type="button">Отмена</button></div><p id="reminderError" role="alert"></p></form><div id="reminderList"></div></section>`;
  main.append(...sections.children);
  const calendar = mountCalendar(main, repo, { tasks: () => bridge.getState().tasks, openTask: id => bridge.openTask?.(id) });
  window.addEventListener("segodnya-show-task-calendar", event => {
    const date = (event as CustomEvent<{ date: string }>).detail.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    bridge.switchView("calendar"); calendar.showDate(date);
  });
  const todayContext = document.createElement("section");
  todayContext.className = "today-context-card";
  todayContext.hidden = true;
  todayContext.setAttribute("aria-label", "Ближайшее событие");
  const todayContextTime = text("p", ""), todayContextTitle = text("p", "");
  todayContextTitle.className = "today-context-title";
  let todayContextDay = "";
  const todayContextLink = button("Открыть календарь", () => {
    bridge.switchView("calendar");
    if (todayContextDay) calendar.showDate(todayContextDay);
  });
  todayContextLink.classList.add("today-context-link");
  todayContext.append(text("h2", "Ближайшее событие"), todayContextTime, todayContextTitle, todayContextLink);
  query("todaySide").append(todayContext);
  function renderTodayContext() {
    const next = nextCalendarContext(repo.entities(), new Date());
    todayContext.hidden = !next;
    todayContextDay = next?.day || "";
    if (!next) return;
    const [year, month, day] = next.day.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    todayContextTime.textContent = date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" }) + " · " + (next.time ?? "весь день");
    todayContextTitle.textContent = next.title;
  }
  window.addEventListener("segodnya-view-changed", () => { if (bridge.getCurrentView() === "today") renderTodayContext(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && bridge.getCurrentView() === "today") renderTodayContext(); });
  const focus = mountFocus(main, repo, () => bridge.switchView("focus"), () => bridge.getState().tasks);
  const renderHabits = mountHabits(main, repo, bridge, bindManualReorder, focus.link);
  const rail = document.querySelector(".rail")!;
  for (const [view, label, icon] of [["habits", "Привычки", "↻"], ["notes", "Заметки", "▤"], ["reminders", "Напоминания", "◷"], ["calendar", "Календарь", "▦"], ["focus", "Фокус", "◷"]]) {
    const nav = button(`${icon} ${label}`, () => bridge.switchView(view)); nav.className = "nav-btn"; nav.dataset.view = view; nav.classList.toggle("active", bridge.getCurrentView() === view); nav.replaceChildren(text("span", icon), text("span", label)); nav.firstElementChild?.setAttribute("aria-hidden", "true");
    rail.insertBefore(nav, rail.querySelector(".settings-nav"));
  }
  const mobileNav = document.querySelector(".mobile-nav-inner")!;
  new ResizeObserver(([entry]) => {
    const height = entry.target.getBoundingClientRect().height;
    if (height > 0) document.documentElement.style.setProperty("--segodnya-nav-height", Math.ceil(height) + "px");
  }).observe(mobileNav.parentElement!, { box: "border-box" });
  const allViews = [
    { id: "today", label: "Сегодня", compact: "Сегодня", icon: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>' },
    { id: "all", label: "Все дела", compact: "Дела", icon: '<path d="M8 6h11M8 12h11M8 18h11"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>' },
    { id: "habits", label: "Привычки", compact: "Привычки", icon: '<path d="m17 3 4 4-4 4M3 11V9a2 2 0 0 1 2-2h16M7 21l-4-4 4-4m14 0v2a2 2 0 0 1-2 2H3"/>' },
    { id: "notes", label: "Заметки", compact: "Заметки", icon: '<path d="M6 3.75h8l4 4v12.5H6z"/><path d="M14 3.75v4h4M9 12h6M9 15.5h6"/>' },
    { id: "reminders", label: "Напоминания", compact: "Напом.", icon: '<circle cx="12" cy="12" r="8.25"/><path d="M12 7v5l3.25 2"/>' },
    { id: "focus", label: "Фокус", compact: "Фокус", icon: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>' },
    { id: "calendar", label: "Календарь", compact: "Календарь", icon: '<rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M7 3v4M17 3v4M3.5 10h17"/>' },
  ];
  rail.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((nav) => { nav.draggable = true; });
  const navigationDialog = document.createElement("dialog"); navigationDialog.className = "organizer-more navigation-dialog";
  navigationDialog.innerHTML = '<header class="category-management-head"><h2 id="sectionsTitle">Разделы</h2><button id="closeSections" class="account-btn note-close" type="button" aria-label="Закрыть">×</button></header><div id="sectionChoices"></div><div id="quickSectionEditor" hidden><p>Выберите четыре быстрых раздела</p><div id="quickSectionSlots"></div><button id="saveQuickSections" class="account-btn primary-account" type="button">Сохранить</button><button id="cancelQuickSections" class="account-btn" type="button">Назад</button></div><button id="configureQuickSections" class="account-btn" type="button">Настроить</button>';
  document.body.append(navigationDialog);
  const mobilePrefId = "navigation:mobile", webPrefId = "navigation:web";
  const defaultQuick = ["today", "all", "calendar", "notes"];
  const preference = (id: string) => repo.entities().find((item) => item.kind === "assignment" && item.organizerFeature === "navigationPreference" && item.preferenceId === id)?.value;
  const localPreference = (id: string) => { try { const raw = localStorage.getItem("segodnya_ui_" + id); return raw ? JSON.parse(raw) as unknown : undefined; } catch { return undefined; } };
  function savePreference(id: string, value: unknown) {
    try { localStorage.setItem("segodnya_ui_" + id, JSON.stringify(value)); } catch { /* The synced local repository remains the source of truth. */ }
    repo.patch(`preference:${id}`, "assignment", { organizerFeature: "navigationPreference", preferenceId: id, value });
  }
  function quickSections(): string[] {
    const value = preference(mobilePrefId) ?? localPreference(mobilePrefId);
    const ids = Array.isArray(value) ? value.filter((id): id is string => allViews.some((view) => view.id === id)) : defaultQuick;
    if (ids.join(",") === "today,all,notes") return defaultQuick;
    return [...new Set([...ids, ...defaultQuick])].slice(0, defaultQuick.length);
  }
  function webOrder(): string[] {
    const value = preference(webPrefId) ?? localPreference(webPrefId);
    const ids = Array.isArray(value) ? value.filter((id): id is string => allViews.some((view) => view.id === id)) : allViews.map((view) => view.id);
    return [...new Set(ids)].concat(allViews.map((view) => view.id).filter((id) => !ids.includes(id)));
  }
  function createNav(view: (typeof allViews)[number]) {
    const nav = document.createElement("button"); nav.type = "button"; nav.className = "nav-btn"; nav.dataset.view = view.id; nav.classList.toggle("active", bridge.getCurrentView() === view.id); nav.setAttribute("aria-label", view.label); nav.title = view.label; if (bridge.getCurrentView() === view.id) nav.setAttribute("aria-current", "page");
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"); icon.setAttribute("viewBox", "0 0 24 24"); icon.setAttribute("fill", "none"); icon.setAttribute("stroke", "currentColor"); icon.setAttribute("stroke-width", "1.8"); icon.setAttribute("stroke-linecap", "round"); icon.setAttribute("stroke-linejoin", "round"); icon.setAttribute("aria-hidden", "true"); icon.innerHTML = view.icon;
    nav.append(icon, text("span", view.label), text("span", view.compact)); nav.children[1].className = "nav-label-full"; nav.children[1].setAttribute("aria-hidden", "true"); nav.children[2].className = "nav-label-compact"; nav.children[2].setAttribute("aria-hidden", "true"); nav.onclick = () => bridge.switchView(view.id); return nav;
  }
  function renderQuickSections() {
    mobileNav.replaceChildren();
    for (const id of quickSections()) { const view = allViews.find((item) => item.id === id)!; mobileNav.append(createNav(view)); }
    const sectionsButton = document.createElement("button"); sectionsButton.type = "button"; sectionsButton.className = "nav-btn sections-button"; sectionsButton.setAttribute("aria-label", "Разделы"); sectionsButton.title = "Разделы";
    sectionsButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/></svg><span>Разделы</span>';
    sectionsButton.onclick = () => openSections(); mobileNav.append(sectionsButton);
  }
  let suppressRailClickUntil = 0;
  function applyWebOrder() {
    const navs = [...rail.querySelectorAll<HTMLButtonElement>(".nav-btn")], byId = new Map(navs.map((nav) => [nav.dataset.view || "", nav]));
    for (const id of webOrder()) { const nav = byId.get(id); if (nav) rail.append(nav); }
  }
  function moveRailItem(nav: HTMLButtonElement, direction: -1 | 1) {
    const items = [...rail.querySelectorAll<HTMLButtonElement>(".nav-btn")], index = items.indexOf(nav), next = index + direction;
    if (next < 0 || next >= items.length) return;
    if (direction < 0) rail.insertBefore(nav, items[next]); else rail.insertBefore(items[next], nav);
    savePreference(webPrefId, [...rail.querySelectorAll<HTMLButtonElement>(".nav-btn")].map((item) => item.dataset.view));
  }
  for (const nav of rail.querySelectorAll<HTMLButtonElement>(".nav-btn")) {
    nav.addEventListener("dragstart", (event) => { event.dataTransfer?.setData("text/plain", nav.dataset.view || ""); if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"; nav.classList.add("is-reordering"); });
    nav.addEventListener("dragend", () => nav.classList.remove("is-reordering"));
    nav.addEventListener("dragover", (event) => { event.preventDefault(); });
    nav.addEventListener("drop", (event) => {
      event.preventDefault(); const id = event.dataTransfer?.getData("text/plain"); const dragged = rail.querySelector<HTMLButtonElement>('[data-view="' + CSS.escape(id || "") + '"]');
      if (!dragged || dragged === nav) return;
      const rect = nav.getBoundingClientRect(); rail.insertBefore(dragged, event.clientY < rect.top + rect.height / 2 ? nav : nav.nextSibling);
      savePreference(webPrefId, [...rail.querySelectorAll<HTMLButtonElement>(".nav-btn")].map((item) => item.dataset.view)); suppressRailClickUntil = Date.now() + 200;
    });
    nav.addEventListener("keydown", (event) => { if ((event.ctrlKey || event.metaKey) && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); moveRailItem(nav, event.key === "ArrowUp" ? -1 : 1); } });
    nav.addEventListener("click", (event) => { if (Date.now() < suppressRailClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); } });
  }
  function renderSectionChoices() {
    const list = query("sectionChoices"); list.replaceChildren();
    const children = () => [...list.querySelectorAll<HTMLElement>(".section-choice")];
    function persistOrder() {
      const order = children().map((row) => row.dataset.section);
      if (order.join(",") === webOrder().join(",")) return;
      savePreference(webPrefId, order);
      applyWebOrder();
    }
    for (const id of webOrder()) {
      const view = allViews.find((item) => item.id === id);
      if (!view) continue;
      const row = document.createElement("div"); row.className = "section-choice"; row.dataset.section = id;
      const handle = button("⠿", () => {}, "Переместить " + view.label + " стрелками вверх или вниз");
      handle.classList.add("section-grip");
      handle.onkeydown = (event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        const other = event.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
        if (!other) return;
        if (event.key === "ArrowUp") list.insertBefore(row, other);
        else list.insertBefore(other, row);
        persistOrder(); handle.focus();
      };
      handle.onpointerdown = (event) => {
        if (!event.isPrimary || event.button !== 0) return;
        handle.setPointerCapture(event.pointerId);
        row.classList.add("is-reordering");
      };
      handle.onpointermove = (event) => {
        if (!handle.hasPointerCapture(event.pointerId)) return;
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".section-choice");
        if (!target || target === row || target.parentElement !== list) return;
        const box = target.getBoundingClientRect();
        list.insertBefore(row, event.clientY < box.top + box.height / 2 ? target : target.nextSibling);
        handle.setPointerCapture(event.pointerId);
      };
      handle.onpointerup = () => { row.classList.remove("is-reordering"); persistOrder(); };
      handle.onpointercancel = () => { renderSectionChoices(); };
      row.append(button(view.label, () => { navigationDialog.close(); bridge.switchView(id); }, view.label), handle);
      list.append(row);
    }
  }
  function openSections() { query("quickSectionEditor").hidden = true; query("sectionChoices").hidden = false; query("configureQuickSections").hidden = false; renderSectionChoices(); navigationDialog.showModal(); }
  query("closeSections").onclick = () => navigationDialog.close();
  query("configureQuickSections").onclick = () => {
    query("sectionChoices").hidden = true; query("configureQuickSections").hidden = true; query("quickSectionEditor").hidden = false;
    const slots = query("quickSectionSlots"); slots.replaceChildren(); const current = quickSections();
    for (let i = 0; i < defaultQuick.length; i++) {
      const label = document.createElement("label"); label.textContent = "Раздел " + (i + 1);
      const select = document.createElement("select"); select.dataset.quickSlot = String(i); select.setAttribute("aria-label", label.textContent);
      for (const view of allViews) select.append(option(view.id, view.label)); select.value = current[i]; label.append(select); slots.append(label);
    }
  };
  const resetOrder = button("Вернуть порядок по умолчанию", () => {
    savePreference(webPrefId, allViews.map((view) => view.id));
    applyWebOrder();
    bridge.show("Порядок разделов восстановлен");
  });
  query("quickSectionEditor").append(resetOrder);
  query("cancelQuickSections").onclick = openSections;
  query("saveQuickSections").onclick = () => {
    const selects = [...query("quickSectionSlots").querySelectorAll<HTMLSelectElement>("select")], values = selects.map((item) => item.value);
    if (new Set(values).size !== defaultQuick.length) { bridge.show("Выберите четыре разных раздела"); return; }
    savePreference(mobilePrefId, values); renderQuickSections(); navigationDialog.close();
  };
  renderQuickSections(); applyWebOrder();

  const syncStatus = text("p", "Локально"); syncStatus.id = "organizerSyncStatus"; syncStatus.className = "organizer-sync"; syncStatus.setAttribute("role", "status");
  const serviceDetails = document.createElement("details"); serviceDetails.className = "settings-details organizer-service";
  const serviceSummary = text("summary", "Обслуживание данных"); serviceDetails.append(serviceSummary);
  serviceDetails.append(syncStatus, button("Повторить синхронизацию", () => void repo.flush()));
  serviceDetails.append(button("Восстановить локальную копию", () => {
    if (confirm("Объединить данные с последней локальной копией? Текущее состояние будет сохранено.")) bridge.show(repo.restoreLatestBackup() ? "Копия объединена" : "Локальной копии пока нет");
  }));
  query("serviceTools").append(serviceDetails);
  const categoryToolbar = document.createElement("div"); categoryToolbar.className = "organizer-tools category-toolbar";
  const filter = document.createElement("div"); filter.id = "categoryFilter"; filter.className = "category-chips"; filter.setAttribute("role", "group"); filter.setAttribute("aria-label", "Фильтр по категории"); filter.tabIndex = 0;
  filter.title = "Прокрутите строку по горизонтали, чтобы увидеть остальные категории";
  const filterHint = text("span", "Прокручивайте категории по горизонтали"); filterHint.id = "categoryFilterHint"; filterHint.className = "organizer-visually-hidden"; filter.setAttribute("aria-describedby", filterHint.id);
  const categoryToolbarActions = document.createElement("div"); categoryToolbarActions.className = "category-toolbar-actions";
  const resetFiltersButton = button("Сбросить фильтры", () => {
    categoryFilter = ""; saveFilter();
    const search = query<HTMLInputElement>("search"); search.value = ""; search.dispatchEvent(new Event("input", { bubbles: true }));
    query("allView").querySelector<HTMLButtonElement>('[data-filter="active"]')?.click(); refreshCategories(); decorateTasks();
  });
  resetFiltersButton.classList.add("category-reset-button"); resetFiltersButton.textContent = "Сброс"; resetFiltersButton.setAttribute("aria-label", "Сбросить фильтры"); resetFiltersButton.title = "Сбросить все фильтры";
  const manageCategoriesButton = button("Управление категориями", () => query<HTMLDialogElement>("categoryManagementDialog").showModal());
  manageCategoriesButton.classList.add("category-management-trigger"); manageCategoriesButton.textContent = "Категории"; manageCategoriesButton.setAttribute("aria-label", "Управление категориями"); manageCategoriesButton.title = "Управление категориями";
  categoryToolbar.append(filter, filterHint, categoryToolbarActions); categoryToolbarActions.append(resetFiltersButton, manageCategoriesButton);
  function updateResetFiltersVisibility() {
    const activeFilter = query("allView").querySelector<HTMLButtonElement>(".filters button[data-filter].active")?.dataset.filter || "active";
    resetFiltersButton.hidden = !categoryFilter && !query<HTMLInputElement>("search").value.trim() && activeFilter === "active";
    query("filterMoreBtn").classList.toggle("active", !!categoryFilter || ["important", "urgent", "progress"].includes(activeFilter));
  }
  query<HTMLInputElement>("search").addEventListener("input", updateResetFiltersVisibility);
  query("allView").querySelector(".filters")?.addEventListener("click", () => queueMicrotask(updateResetFiltersVisibility));
  query("filterMore").querySelector(".filter-menu")!.append(categoryToolbar);
  const managementDialog = document.createElement("dialog"); managementDialog.id = "categoryManagementDialog"; managementDialog.className = "organizer-more category-management-dialog";
  managementDialog.innerHTML = '<header class="category-management-head"><h2>Управление категориями</h2><button id="closeCategoryManagement" class="account-btn note-close" type="button" aria-label="Закрыть управление категориями">×</button></header><div id="categoryList" class="category-management-list"></div><button id="newManagedCategory" class="account-btn" type="button">+ Новая категория</button><form id="categoryManagementCreateForm" hidden><label>Название категории<input id="managedCategoryName" required maxlength="120" autocomplete="off"></label><div class="organizer-actions"><button id="cancelManagedCategory" class="account-btn" type="button">Отмена</button><button class="account-btn" type="submit">Создать</button></div></form>';
  document.body.append(managementDialog);
  query("closeCategoryManagement").onclick = () => managementDialog.close();
  query("newManagedCategory").onclick = () => { query<HTMLFormElement>("categoryManagementCreateForm").hidden = false; query<HTMLInputElement>("managedCategoryName").focus(); };
  query("cancelManagedCategory").onclick = () => { query<HTMLFormElement>("categoryManagementCreateForm").hidden = true; query<HTMLInputElement>("managedCategoryName").value = ""; };
  query<HTMLFormElement>("categoryManagementCreateForm").onsubmit = (event) => {
    event.preventDefault(); const input = query<HTMLInputElement>("managedCategoryName"), title = input.value.trim(); if (!title) { input.focus(); return; }
    if (categories().some((item) => String(item.title || "").trim().toLocaleLowerCase() === title.toLocaleLowerCase())) { input.setCustomValidity("Такая категория уже есть"); input.reportValidity(); input.setCustomValidity(""); return; }
    repo.patch(crypto.randomUUID(), "category", { title, color: "#58735d", deletedAt: 0 }); input.value = ""; query<HTMLFormElement>("categoryManagementCreateForm").hidden = true; refreshCategories();
  };
  const modalField = document.createElement("label"); modalField.className = "field"; modalField.textContent = "Категория";
  const taskCategory = document.createElement("select"); taskCategory.id = "taskCategory"; taskCategory.setAttribute("aria-label", "Категория дела"); modalField.append(taskCategory);
  const taskFormScroll = query("taskFormScroll");
  taskFormScroll.insertBefore(modalField, taskFormScroll.querySelector(".field"));
  const categoryDialog = document.createElement("dialog"); categoryDialog.className = "organizer-more category-create-dialog";
  categoryDialog.innerHTML = '<form id="taskCategoryCreateForm"><h3>Новая категория</h3><label>Название категории<input id="taskCategoryCreateName" required maxlength="120" autocomplete="off"></label><div class="organizer-actions"><button class="account-btn" id="cancelTaskCategory" type="button">Отмена</button><button class="account-btn" type="submit">Создать</button></div></form>';
  document.body.append(categoryDialog);
  const categoryDeleteDialog = document.createElement("dialog"); categoryDeleteDialog.id = "deleteCategoryDialog";
  categoryDeleteDialog.className = "organizer-more category-delete-dialog";
  categoryDeleteDialog.innerHTML = '<form><h3>Удалить категорию?</h3><p id="deleteCategoryMessage"></p><div class="organizer-actions"><button class="account-btn" id="cancelCategoryDelete" type="button">Отмена</button><button class="account-btn danger-action" id="confirmCategoryDelete" type="button">Удалить</button></div></form>';
  document.body.append(categoryDeleteDialog);
  query("cancelTaskCategory").onclick = () => categoryDialog.close();
  let editingTaskId: string | null = null;
  const all = () => repo.entities();
  let categoryPendingDelete = "";
  query("cancelCategoryDelete").onclick = () => categoryDeleteDialog.close();
  query("confirmCategoryDelete").onclick = () => {
    const item = all().find((candidate) => candidate.kind === "category" && candidate.id === categoryPendingDelete && active(candidate));
    if (!item) { categoryDeleteDialog.close(); return; }
    const changes: Array<{ id: string; kind: OrganizerEntity["kind"]; values: Record<string, unknown> }> = all().filter((entry) => entry.kind === "assignment" && entry.categoryId === item.id && active(entry))
      .map((entry) => ({ id: entry.id, kind: entry.kind, values: { categoryId: "", deletedAt: 0 } }));
    changes.push({ id: item.id, kind: item.kind, values: { deletedAt: Date.now() } });
    repo.patchMany(changes);
    if (categoryFilter === item.id) categoryFilter = "";
    saveFilter(); categoryDeleteDialog.close(); refreshCategories(); decorateTasks();
  };
  const initialManualOrder = (items: OrganizerEntity[]) => {
    const ranks = items.map((item) => Number(item.manualOrder)).filter(Number.isFinite);
    return ranks.length === items.length && ranks.length ? Math.min(...ranks) - 1 : undefined;
  };
  const manualSort = (items: OrganizerEntity[]) => [...items].sort((a, b) => {
    const aOrder = Number(a.manualOrder), bOrder = Number(b.manualOrder);
    if (Number.isFinite(aOrder) && Number.isFinite(bOrder)) return aOrder - bOrder || a.id.localeCompare(b.id);
    return Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || a.id.localeCompare(b.id);
  });
  function persistManualOrder(items: OrganizerEntity[]) {
    repo.patchMany(items.map((item, index) => ({ id: item.id, kind: item.kind, values: { manualOrder: index } })));
  }
  function bindManualReorder(list: HTMLElement, refreshList: () => void, saveOrder = persistManualOrder, saveIds?: (ids: string[], group: string) => void) {
    type DragState = { row: HTMLElement; placeholder: HTMLElement; pointerId: number; startX: number; startY: number; group: string; active: boolean; holdTimer?: number; original: { cssText: string; width: string } };
    let drag: DragState | null = null;
    const rows = () => [...list.querySelectorAll<HTMLElement>("[data-order-row]")];
    const cleanup = (current: DragState) => {
      if (current.holdTimer) window.clearTimeout(current.holdTimer);
      current.row.classList.remove("is-dragging"); current.row.style.cssText = current.original.cssText;
      if (current.placeholder.parentElement) current.placeholder.replaceWith(current.row);
    };
    const reorderAt = (x: number, y: number, current: DragState) => {
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-order-row]");
      if (!target || target === current.row || target.dataset.orderGroup !== current.group || target.parentElement !== list) return;
      const rect = target.getBoundingClientRect(); list.insertBefore(current.placeholder, y < rect.top + rect.height / 2 ? target : target.nextSibling);
    };
    const begin = (current: DragState) => {
      if (current.active) return;
      const rect = current.row.getBoundingClientRect();
      const { marginTop, marginBottom } = getComputedStyle(current.row);
      current.active = true; current.row.classList.add("is-dragging");
      try { current.row.setPointerCapture(current.pointerId); } catch { /* pointer may have ended */ }
      // Keep the same space in the list, even when a redesign adds card margins.
      current.placeholder.className = "organizer-sort-placeholder";
      Object.assign(current.placeholder.style, { boxSizing: "border-box", height: `${rect.height}px`, marginTop, marginBottom });
      current.row.before(current.placeholder);
      current.original = { cssText: current.row.style.cssText, width: current.row.style.width };
      Object.assign(current.row.style, { position: "fixed", margin: "0", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, zIndex: "1000", pointerEvents: "none" });
    };
    const commit = (current: DragState, cancelled = false) => {
      drag = null; const activeDrag = current.active && !cancelled;
      const id = current.row.dataset.entityId || ""; cleanup(current);
      if (!activeDrag) return;
      const ids = [...list.querySelectorAll<HTMLElement>(`[data-order-row][data-order-group="${CSS.escape(current.group)}"]`)].map((row) => row.dataset.entityId);
      const oldIds = current.placeholder.dataset.originalOrder?.split(",") || [];
      list.dataset.suppressClick = "true"; window.setTimeout(() => { delete list.dataset.suppressClick; }, 0);
      if (ids.join(",") === oldIds.join(",")) return;
      const groupItems = ids.map((entityId) => all().find((item) => item.id === entityId)).filter((item): item is OrganizerEntity => !!item);
      if (saveIds) saveIds(ids.filter((value): value is string => !!value), current.group); else saveOrder(groupItems); refreshList(); list.querySelector<HTMLElement>(`[data-entity-id="${CSS.escape(id)}"]`)?.focus();
    };
    const finish = (event: PointerEvent, cancelled = false) => { const current = drag; if (current && event.pointerId === current.pointerId) commit(current, cancelled); };
    list.onpointerdown = (event) => {
      if (list.dataset.sortDisabled === "true") return;
      if (event.button !== undefined && event.button !== 0 || (event.target as HTMLElement).closest(".organizer-item-actions, .note-menu, .reminder-more, input, textarea, select, summary, a, button:not(.note-select,.reminder-open)")) return;
      const row = (event.target as HTMLElement).closest<HTMLElement>("[data-order-row]"); if (!row || row.parentElement !== list) return;

      const placeholder = document.createElement("div");
      drag = { row, placeholder, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, group: row.dataset.orderGroup || "", active: false, original: { cssText: row.style.cssText, width: row.style.width } };
      placeholder.dataset.originalOrder = rows().filter((candidate) => candidate.dataset.orderGroup === drag!.group).map((candidate) => candidate.dataset.entityId).join(",");
      if (event.pointerType === "touch" || event.pointerType === "pen") drag.holdTimer = window.setTimeout(() => { if (drag?.pointerId === event.pointerId) begin(drag); }, 430);
    };
    list.onpointermove = (event) => {
      const current = drag; if (!current || event.pointerId !== current.pointerId) return;
      const dx = Math.abs(event.clientX - current.startX), dy = Math.abs(event.clientY - current.startY);
      if (!current.active && (event.pointerType === "touch" || event.pointerType === "pen") && (dx > 10 || dy > 10)) { if (current.holdTimer) clearTimeout(current.holdTimer); drag = null; return; }
      if (!current.active && event.pointerType !== "touch" && event.pointerType !== "pen" && Math.hypot(dx, dy) >= 6) begin(current);
      if (!current.active) return;
      event.preventDefault(); current.row.style.top = `${event.clientY - current.row.getBoundingClientRect().height / 2}px`; reorderAt(event.clientX, event.clientY, current);
    };
    list.ontouchmove = event => { if (drag?.active && event.cancelable) event.preventDefault(); };
    list.onpointerup = (event) => finish(event); list.onpointercancel = (event) => finish(event, true);
    if (list.dataset.clickGuard !== "true") {
      list.dataset.clickGuard = "true";
      list.addEventListener("click", (event) => { if (list.dataset.suppressClick === "true") { delete list.dataset.suppressClick; event.preventDefault(); event.stopPropagation(); } }, true);
    }
    list.onkeydown = (event) => {
      if (list.dataset.sortDisabled === "true" || !(event.ctrlKey || event.metaKey) || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      const row = (event.target as HTMLElement).closest<HTMLElement>("[data-order-row]"); if (!row) return;
      const group = rows().filter((candidate) => candidate.dataset.orderGroup === row.dataset.orderGroup), index = group.indexOf(row), next = index + (event.key === "ArrowUp" ? -1 : 1);
      if (next < 0 || next >= group.length) return;
      event.preventDefault(); const id = row.dataset.entityId; group.splice(next, 0, group.splice(index, 1)[0]);
      if (saveIds) saveIds(group.map(candidate => candidate.dataset.entityId!), row.dataset.orderGroup || "");
      else saveOrder(group.map((candidate) => all().find((item) => item.id === candidate.dataset.entityId)).filter((item): item is OrganizerEntity => !!item));
      refreshList(); list.querySelector<HTMLElement>(`[data-entity-id="${CSS.escape(id || "")}"]`)?.focus();
    };
  }
  const categories = () => all().filter((item) => item.kind === "category" && active(item));
  const assignments = () => new Map(all().filter((item) => item.kind === "assignment" && !item.organizerFeature && active(item)).map((item) => [String(item.taskId), String(item.categoryId || "")]));
  function saveFilter() { localStorage.setItem(`segodnya_category_filter:${repo.scopeUid() || "guest"}`, categoryFilter); }
  filter.onclick = (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-category]");
    if (!target) return;
    categoryFilter = target.dataset.category || ""; saveFilter(); refreshCategories(); decorateTasks();
  };
  function fillCategories(select: HTMLSelectElement, firstLabel: string, categoryItems = categories()) {
    const value = select.value; select.replaceChildren(option("", firstLabel), ...categoryItems.map((item) => option(item.id, item.title || "Без названия")), option("__create_category__", "+ Новая категория"), option("__manage_categories__", "Управлять категориями")); select.value = value;
  }
  function createCategoryForTask(select: HTMLSelectElement, taskId: string | null, previous: string) {
    select.value = previous;
    const input = query<HTMLInputElement>("taskCategoryCreateName"); input.value = "";
    categoryDialog.showModal(); requestAnimationFrame(() => input.focus());
    const form = query<HTMLFormElement>("taskCategoryCreateForm");
    form.onsubmit = (event) => {
      event.preventDefault(); const title = input.value.trim(); if (!title) { input.focus(); return; }
      const duplicate = categories().find((item) => String(item.title || "").trim().toLocaleLowerCase() === title.toLocaleLowerCase());
      if (duplicate) { categoryDialog.close(); select.value = duplicate.id; if (taskId) repo.patch(`assignment:${taskId}`, "assignment", { taskId, categoryId: duplicate.id, deletedAt: 0 }); return; }
      const id = crypto.randomUUID(); repo.patch(id, "category", { title, color: "#58735d", deletedAt: 0 });
      if (taskId) repo.patch(`assignment:${taskId}`, "assignment", { taskId, categoryId: id, deletedAt: 0 });
      categoryDialog.close(); refreshCategories(); select.value = id;
    };
  }
  function refreshCategories() {
    const categoryItems = categories();
    if (categoryFilter && categoryFilter !== "__none" && !categoryItems.some((item) => item.id === categoryFilter)) categoryFilter = "";
    filter.replaceChildren();
    const choices: Array<[string, string]> = [["", "Все категории"], ...categoryItems.map((item) => [item.id, item.title || "Без названия"] as [string, string]), ["__none", "Без категории"]];
    for (const [id, label] of choices) { const chip = button(label, () => {}, label); chip.dataset.category = id; chip.classList.toggle("active", categoryFilter === id); filter.append(chip); }
    updateResetFiltersVisibility();
    const previousCategory = taskCategory.value; fillCategories(taskCategory, "Без категории", categoryItems); taskCategory.value = previousCategory;
    const list = query("categoryList"); list.replaceChildren();
    for (const item of categoryItems) {
      const row = document.createElement("div"); row.className = "category-management-row";
      const name = text("strong", item.title || "Без названия"); name.className = "category-management-name";
      const rename = button("✎", () => {
        const input = document.createElement("input"); input.value = item.title || ""; input.maxLength = 120; input.setAttribute("aria-label", `Новое название категории ${item.title || ""}`);
        const save = button("Сохранить", () => { const title = input.value.trim(); if (!title) { input.focus(); return; } if (categories().some((other) => other.id !== item.id && String(other.title || "").trim().toLocaleLowerCase() === title.toLocaleLowerCase())) { input.setCustomValidity("Такая категория уже есть"); input.reportValidity(); input.setCustomValidity(""); return; } repo.patch(item.id, "category", { title }); refreshCategories(); }, "Сохранить название категории");
        const cancel = button("Отмена", refreshCategories, "Отменить переименование категории"); row.replaceChildren(input, save, cancel); input.focus();
      }, `Переименовать категорию ${item.title || ""}`); rename.classList.add("category-edit-button"); rename.title = "Переименовать";
      const color = document.createElement("input"); color.type = "color"; color.value = /^#[\da-f]{6}$/i.test(String(item.color)) ? String(item.color) : "#58735d";
      color.setAttribute("aria-label", "Цвет категории"); color.onchange = () => repo.patch(item.id, "category", { color: color.value });
      const remove = button("×", () => {
        categoryPendingDelete = item.id;
        query("deleteCategoryMessage").textContent = `Удалить категорию „${item.title || "Без названия"}“? Задачи из этой категории сохранятся без категории.`;
        categoryDeleteDialog.showModal();
      }, `Удалить категорию ${item.title || ""}`); remove.classList.add("category-delete-button"); remove.title = "Удалить категорию";
      row.append(name, color, rename, remove); list.append(row);
    }
    if (!categories().length) list.append(text("p", "Категорий пока нет"));
  }
  function decorateTasks() {
    const entities = all();
    const categoryItems = entities.filter((item) => item.kind === "category" && active(item));
    const categoryNames = new Map(categoryItems.map((item) => [item.id, item.title || "Категория"]));
    const signature = JSON.stringify(categoryItems.map((item) => [item.id, item.title]));
    const assigned = new Map(entities.filter((item) => item.kind === "assignment" && !item.organizerFeature && active(item)).map((item) => [String(item.taskId), String(item.categoryId || "")]));
    const available = new Set(categoryNames.keys());
    for (const row of document.querySelectorAll<HTMLElement>(".task")) {
      const taskId = row.dataset.id || row.querySelector<HTMLElement>("[data-id]")?.dataset.id;
      if (!taskId) continue;
      const category = assigned.get(taskId) || ""; const effective = available.has(category) ? category : "";
      row.dataset.categoryFiltered = String(row.closest("#allList") !== null && !!categoryFilter && (categoryFilter === "__none" ? !!effective : effective !== categoryFilter));
      let select = row.querySelector<HTMLSelectElement>(".task-category");
      if (!select) {
        select = document.createElement("select"); select.className = "task-category"; select.setAttribute("aria-label", "Категория задачи");
        select.onclick = (event) => event.stopPropagation(); select.onchange = () => {
          if (select!.value === "__manage_categories__") { select!.value = select!.dataset.previousValue || effective; managementDialog.showModal(); return; }
          if (select!.value === "__create_category__") { createCategoryForTask(select!, taskId, effective); return; }
          repo.patch(`assignment:${taskId}`, "assignment", { taskId, categoryId: select!.value, deletedAt: 0 });
          select!.dataset.previousValue = select!.value;
        };
        const container = row.querySelector<HTMLElement>(".task-more-menu") ?? row.querySelector<HTMLElement>(".task-inline-actions");
        if (container) container.insertBefore(select, container.firstChild);
        else (row.querySelector(".task-content") || row).append(select);
      }
      if (select.dataset.signature !== signature) { fillCategories(select, "Без категории", categoryItems); select.dataset.signature = signature; }
      const container = row.querySelector<HTMLElement>(".task-more-menu") ?? row.querySelector<HTMLElement>(".task-inline-actions");
      if (container && select.parentElement !== container) container.insertBefore(select, container.firstChild);
      else if (container && container.firstElementChild !== select) container.insertBefore(select, container.firstChild);
      let badge = row.querySelector<HTMLElement>(".task-category-label");
      if (effective && !badge) {
        badge = document.createElement("span");
        badge.className = "task-category-label";
        row.querySelector(".task-body")?.append(badge);
      }
      if (badge) {
        badge.textContent = categoryNames.get(effective) || "";
        badge.hidden = !effective;
      }
      select.value = effective; select.dataset.previousValue = effective; select.title = effective ? categoryNames.get(effective) || "Категория" : "Выбрать категорию";
    }
    const rows = [...document.querySelectorAll<HTMLElement>("#allList .task")];
    const count = categoryFilter ? `${rows.filter((row) => row.dataset.categoryFiltered !== "true").length} из ${rows.length}` : String(rows.length);
    if (query("allCount").textContent !== count) query("allCount").textContent = count;
    updateResetFiltersVisibility();
  }
  let decorationQueued = false;
  const taskListObserver = new MutationObserver((records) => {
    if (!records.some((record) => record.addedNodes.length || record.removedNodes.length) || decorationQueued) return;
    decorationQueued = true;
    requestAnimationFrame(() => { decorationQueued = false; decorateTasks(); });
  });
  for (const list of main.querySelectorAll(".task-list")) taskListObserver.observe(list, { childList: true, subtree: true });
  // Category decoration changes child nodes only once; subsequent passes update values/attributes.
  window.addEventListener("segodnya-task-editor", (event) => {
    const id = (event as CustomEvent<{ id: string | null }>).detail.id; editingTaskId = id; refreshCategories(); taskCategory.value = id ? assignments().get(String(id)) || "" : ""; taskCategory.dataset.previousValue = taskCategory.value;
  });
  taskCategory.onchange = () => {
    if (taskCategory.value === "__manage_categories__") { taskCategory.value = taskCategory.dataset.previousValue || (editingTaskId ? assignments().get(editingTaskId) || "" : ""); managementDialog.showModal(); return; }
    if (taskCategory.value === "__create_category__") { createCategoryForTask(taskCategory, editingTaskId, taskCategory.dataset.previousValue || (editingTaskId ? assignments().get(editingTaskId) || "" : "")); return; }
    taskCategory.dataset.previousValue = taskCategory.value;
  };
  window.addEventListener("segodnya-task-saved", (event) => {
    const taskId = String((event as CustomEvent<{ id: string }>).detail.id);
    if (taskCategory.value || assignments().has(taskId)) repo.patch(`assignment:${taskId}`, "assignment", { taskId, categoryId: taskCategory.value, deletedAt: 0 });
  });

  let noteBaseRich: unknown;
  let noteSaveRevision = 0;
  let noteSavedTimer: ReturnType<typeof setTimeout> | undefined;
  function clearNoteSavedStatus() {
    noteSaveRevision++;
    clearTimeout(noteSavedTimer);
    query("noteSavedLocally").textContent = "";
  }
  function checkNoteSavedLocally(id: string) {
    clearNoteSavedStatus();
    const revision = noteSaveRevision;
    noteSavedTimer = setTimeout(async () => {
      try { await repo.flushLocalStorage(); } catch { return; }
      if (noteId !== id || noteSaveRevision !== revision || noteUnsaved ||
          !query("noteSaveStatus").hidden || !query("reloadNote").hidden) return;
      query("noteSavedLocally").textContent = "Сохранено на устройстве";
    }, 220);
  }
  const noteEditor = createNoteEditor(query("noteBodyMount"), saveNoteBody);
  function openNote(item: OrganizerEntity) {
    if (noteUnsaved && !confirm("Не удалось сохранить текст. Закрыть редактор? Несохранённый текст может быть потерян.")) return;
    noteUnsaved = false;
    clearNoteSavedStatus();
    noteId = item.id; query("noteEditor").hidden = false;
    const toolbar = query("noteEditor").querySelector<HTMLElement>(".note-format-tools");
    if (toolbar && matchMedia("(max-width: 720px)").matches) {
      toolbar.hidden = true; query("toggleNoteFormat").setAttribute("aria-expanded", "false");
    }
 query("noteEditor").querySelector("details")?.removeAttribute("open");
    query<HTMLInputElement>("noteTitle").value = item.title || ""; const body = item.body || "";
    const rich = readFormattedNote(item.richBody, body);
    try { noteEditor.commands.setContent(rich ?? plainNoteDocument(body), { emitUpdate: false, errorOnInvalidContent: true }); }
    catch { noteEditor.commands.setContent(plainNoteDocument(body), { emitUpdate: false }); }
    noteBaseRich = item.richBody;
    noteBaseBody = item.body || ""; query("reloadNote").hidden = true; query("noteSaveStatus").hidden = true; query("notesView").classList.add("note-editing");
    if (item.richBody && !rich) {
      const status = query("noteSaveStatus");
      status.textContent = "Текст изменён в другой версии приложения. Предыдущее форматирование сохранится отдельной копией при следующем редактировании.";
      status.hidden = false;
    }
    query("pinNote").textContent = item.pinned ? "Открепить" : "Закрепить"; renderLinks(item.body || ""); renderNotes();
  }
  function renderLinks(body: string) {
    const links = query("noteLinks"); links.replaceChildren();
    for (const url of [...new Set(body.match(/https?:\/\/[^\s<>"']+/g) || [])].slice(0, 40)) {
      const anchor = document.createElement("a"); anchor.href = url; anchor.textContent = url; anchor.target = "_blank"; anchor.rel = "noopener noreferrer"; links.append(anchor);
    }
  }
  function disclosureSearch(toggleId: string, inputId: string) {
    const toggle = query(toggleId), input = query<HTMLInputElement>(inputId), container = input.parentElement!;
    toggle.onclick = () => {
      container.hidden = !container.hidden;
      toggle.setAttribute("aria-expanded", String(!container.hidden));
      if (!container.hidden) input.focus();
    };
    input.addEventListener("input", () => toggle.classList.toggle("active", !!input.value.trim()));
  }
  disclosureSearch("toggleNoteSearch", "noteSearch");
  query("saveNoteTop").onclick = () => query("closeNote").click();
  query("toggleNoteFormat").onpointerdown = (event) => { event.preventDefault(); };
  query("toggleNoteFormat").onclick = () => {
    const toolbar = query("noteEditor").querySelector<HTMLElement>(".note-format-tools")!;
    toolbar.hidden = !toolbar.hidden;
    query("toggleNoteFormat").setAttribute("aria-expanded", String(!toolbar.hidden));
  };

  async function removeNote(item: OrganizerEntity) {
    const scope = repo.scopeUid();
    if (!await confirmRemoval("заметку", item.title || item.body?.split("\n")[0]?.slice(0, 100) || "", "Удаление окончательное.") || scope !== repo.scopeUid()) return false;
    repo.patch(item.id, "note", { deletedAt: Date.now(), archived: false, notesUiVersion: 1 });
    return true;
  }
  function renderNotes() {
    const search = query<HTMLInputElement>("noteSearch").value.trim().toLocaleLowerCase();
    const candidates = all().filter((item) => item.kind === "note" && !item.deletedAt && !item.archived)
      .filter((item) => `${item.title || ""}\n${item.body || ""}`.toLocaleLowerCase().includes(search));
    const notes = [...manualSort(candidates.filter((item) => !!item.pinned)), ...manualSort(candidates.filter((item) => !item.pinned))];
    const list = query("noteList"); list.replaceChildren();
    for (const item of notes) {
      const row = document.createElement("article"); row.className = "organizer-note"; row.dataset.orderRow = ""; row.dataset.orderGroup = item.pinned ? "pinned" : "normal"; row.dataset.entityId = item.id;
      row.tabIndex = 0; row.setAttribute("aria-label", `Заметка: ${item.title || item.body?.split("\n")[0]?.slice(0, 100) || "Пустая заметка"}. Для изменения порядка используйте Control и стрелки вверх или вниз.`); row.setAttribute("aria-keyshortcuts", "Control+ArrowUp Control+ArrowDown");
      const body = text("span", item.body || "");
      body.className = "note-preview";
      const title = button((item.pinned ? "★ " : "") + (item.title || item.body?.split("\n")[0]?.slice(0, 100) || "Пустая заметка"), () => openNote(item));
      title.classList.add("note-select");
      const heading = document.createElement("div"); heading.className = "organizer-item-heading";
      const copy = document.createElement("div"); copy.className = "organizer-item-copy";
      title.setAttribute("aria-label", title.textContent || "Пустая заметка");
      copy.append(title);
      if (item.body) title.append(body);
      heading.append(copy);
      row.onclick = (event) => {
        if (!(event.target as Element).closest("button,details")) openNote(item);
      };
      const actions = document.createElement("details"); actions.className = "note-menu list-menu";
      const summary = document.createElement("summary"); summary.textContent = "⋯"; summary.title = "Действия с заметкой";
      summary.setAttribute("aria-label", "Действия с заметкой");
      const commands = document.createElement("div");
      commands.append(button(item.pinned ? "Открепить" : "Закрепить", () => repo.patch(item.id, "note", { pinned: !item.pinned })),
        button("Удалить", () => {
          void removeNote(item);
        }, "Удалить заметку"));
      actions.append(summary, commands);
      heading.append(actions); row.append(heading);
      list.append(row);
    }
    if (!notes.length) list.append(text("p", search ? "Ничего не найдено" : "Заметок нет"), search ? button("Сбросить поиск", () => { query<HTMLInputElement>("noteSearch").value = ""; renderNotes(); }) : button("Создать заметку", () => query("newNote").click()));
    list.dataset.sortDisabled = String(!!search);
    bindManualReorder(list, renderNotes);
    if (noteId) {
      const current = all().find((item) => item.id === noteId);
      if (current && ((current.body || "") !== noteBaseBody || current.richBody !== noteBaseRich)) {
        query("reloadNote").hidden = false;
        clearNoteSavedStatus();
      }
      if (current) query("pinNote").textContent = current.pinned ? "Открепить" : "Закрепить";
    }
  }
  const openNewNote = () => {
    if (noteUnsaved && !confirm("Не удалось сохранить текст. Продолжить и закрыть редактор? Несохранённый текст может быть потерян.")) return;
    noteUnsaved = false;
    const id = crypto.randomUUID(), group = all().filter((item) => item.kind === "note" && !item.deletedAt && !item.archived && !item.pinned);
    const order = initialManualOrder(group); repo.patch(id, "note", { title: "", body: "", pinned: false, archived: false, deletedAt: 0, notesUiVersion: 1, ...(order === undefined ? {} : { manualOrder: order }) });
    openNote(all().find((item) => item.id === id)!); query("noteBody").focus();
  };
  query("newNote").onclick = openNewNote;
  const doneNote = query<HTMLButtonElement>("closeNote");
  doneNote.onclick = async () => {
    const id = noteId;
    if (!id) return;
    doneNote.disabled = true;
    const title = query<HTMLInputElement>("noteTitle");
    title.readOnly = true; noteEditor.setEditable(false, false);
    try {
      if (noteUnsaved) throw new Error("Не удалось сохранить заметку");
      await repo.flushLocalStorage();
      if (noteId !== id) return;
      noteId = null;
      query("noteEditor").querySelector("details")?.removeAttribute("open");
      query("noteEditor").hidden = true;
      query("notesView").classList.remove("note-editing");
      renderNotes();
      void repo.flush();
    } catch {
      if (noteId !== id) return;
      const status = query("noteSaveStatus");
      status.textContent = "Не удалось сохранить заметку. Текст остаётся в редакторе.";
      status.hidden = false;
    } finally {
      doneNote.disabled = false;
      title.readOnly = false; noteEditor.setEditable(true, false);
    }
  };
  query("reloadNote").onclick = () => { const item = all().find((candidate) => candidate.id === noteId); if (item) openNote(item); };
  query<HTMLInputElement>("noteTitle").oninput = () => {
    if (!noteId) return;
    try {
      repo.patch(noteId, "note", { title: query<HTMLInputElement>("noteTitle").value, archived: false, deletedAt: 0, notesUiVersion: 1 });
      noteUnsaved = false; query("noteSaveStatus").hidden = true;
      checkNoteSavedLocally(noteId);
    } catch {
      clearNoteSavedStatus();
      noteUnsaved = true; query("noteSaveStatus").hidden = false;
      query("noteSaveStatus").textContent = "Не удалось сохранить. Скопируйте текст перед закрытием.";
    }
  };
  function saveNoteBody(body: string, richBody: string) {
    if (!noteId) return;
    const current = all().find((item) => item.id === noteId);
    try {
      if (current && ((current.body || "") !== noteBaseBody || current.richBody !== noteBaseRich)) {
        repo.patch(crypto.randomUUID(), "note", { title: (current.title || "Без названия") + " · сохранённая версия",
          body: current.body || "", richBody: current.richBody || "", conflictOf: noteId, deletedAt: 0 });
      }
      const prior = current && readFormattedNote(current.richBody);
      if (prior && projectPlainText(prior) !== (current.body || "")) {
        repo.patch(crypto.randomUUID(), "note", { title: (current.title || "Без названия") + " · форматированная версия",
          body: projectPlainText(prior), richBody: current.richBody, conflictOf: noteId, deletedAt: 0 });
      }
      noteBaseBody = body;
      noteBaseRich = richBody;
      repo.patch(noteId, "note", { body, richBody, archived: false, deletedAt: 0, notesUiVersion: 1 });
      noteUnsaved = false; query("reloadNote").hidden = true; query("noteSaveStatus").hidden = true; renderLinks(body);
      checkNoteSavedLocally(noteId);
    } catch {
      clearNoteSavedStatus();
      noteUnsaved = true; query("noteSaveStatus").hidden = false;
      query("noteSaveStatus").textContent = "Не удалось сохранить текст. Скопируйте его перед закрытием.";
    }
  }
  const noteActions = query<HTMLDetailsElement>("noteActions");
  const closeNoteActions = () => { noteActions.open = false; };
  document.addEventListener("click", (event) => { if (noteActions.open && !noteActions.contains(event.target as Node)) closeNoteActions(); });
  noteActions.addEventListener("keydown", (event) => { if (event.key === "Escape") closeNoteActions(); });
  query("pinNote").onclick = () => { const item = all().find((entry) => entry.id === noteId); if (item) repo.patch(item.id, "note", { pinned: !item.pinned, archived: false, deletedAt: 0, notesUiVersion: 1 }); closeNoteActions(); };
  query("removeNoteMenu").onclick = () => query("removeNoteTop").click();
  query("removeNoteTop").onclick = async () => { const item = all().find((entry) => entry.id === noteId); if (!item || !await removeNote(item)) { closeNoteActions(); return; } if (noteId !== item.id) return; noteId = null; query("noteEditor").hidden = true; query("notesView").classList.remove("note-editing"); closeNoteActions(); };
  query("copyNote").onclick = () => { void navigator.clipboard.writeText(`${query<HTMLInputElement>("noteTitle").value}\n${projectPlainText(noteEditor.getJSON())}`).then(() => bridge.show("Скопировано"), () => bridge.show("Выделите и скопируйте текст заметки")); closeNoteActions(); };
  query("noteToTask").onclick = () => { const value = query<HTMLInputElement>("noteTitle").value || projectPlainText(noteEditor.getJSON()); if (value.trim()) bridge.createTask(value, "all"); closeNoteActions(); };
  query("noteSearch").addEventListener("input", renderNotes);

  const weekLabels = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
  weekLabels.forEach((label, day) => { const field = document.createElement("label"), input = document.createElement("input"); input.type = "checkbox"; input.value = String(day); field.append(input, document.createTextNode(label)); query("reminderWeekdays").append(field); });
  function recurrenceFields() {
    const repeat = query<HTMLSelectElement>("reminderRepeat").value;
    query("monthDayField").hidden = repeat !== "monthly"; query("intervalField").hidden = repeat !== "interval";
    query("reminderWeekdays").hidden = repeat !== "weekly" && repeat !== "biweekly";
  }
  query<HTMLSelectElement>("reminderRepeat").onchange = recurrenceFields;
  function renderReminderTimes(times: string[]) {
    const list = query("reminderTimes"); list.replaceChildren();
    times.forEach((time, index) => {
      const row = document.createElement("div"); row.className = "reminder-time-row";
      const input = document.createElement("input"); input.type = "time"; input.value = time; input.required = true; input.setAttribute("aria-label", `Время ${index + 1}`);
      row.append(input);
      if (times.length > 1) row.append(button("×", () => { times.splice(index, 1); renderReminderTimes(times); }, `Удалить время ${index + 1}`));
      list.append(row);
    });
  }
  query("addReminderTime").onclick = () => {
    const inputs = [...query("reminderTimes").querySelectorAll<HTMLInputElement>('input[type="time"]')];
    const used = new Set(inputs.map((input) => input.value)); let next = "08:00";
    for (let minute = 8 * 60; minute < 24 * 60; minute++) { const candidate = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`; if (!used.has(candidate)) { next = candidate; break; } }
    renderReminderTimes([...inputs.map((input) => input.value), next]);
  };
  const readReminderTimes = () => [...query("reminderTimes").querySelectorAll<HTMLInputElement>('input[type="time"]')].map((input) => input.value).filter(Boolean);
  const quietHours = document.createElement("details");
  quietHours.className = "reminder-quiet-hours";
  quietHours.innerHTML = '<summary>Тихие часы</summary><label><input type="checkbox"> Включить</label><label>Начало<input type="time"></label><label>Окончание<input type="time"></label>';
  query("notificationStatus").after(quietHours);
  const [quietEnabled, quietStart, quietEnd] = quietHours.querySelectorAll("input");
  const renderQuietHours = () => {
    const saved = quietHoursSchema.safeParse(preference("quietHours"));
    const value = saved.success ? saved.data : quietHoursSchema.parse({});
    quietEnabled.checked = value.enabled;
    quietStart.value = value.start;
    quietEnd.value = value.end;
  };
  quietHours.onchange = () => {
    const value = quietHoursSchema.safeParse({ enabled: quietEnabled.checked, start: quietStart.value, end: quietEnd.value });
    if (value.success) savePreference("quietHours", value.data);
  };
  renderQuietHours();
  repo.addEventListener("change", renderQuietHours);
  let reminderAlertEditor: ReturnType<typeof createAlertPolicyEditor> | undefined;
  function openReminder(item?: OrganizerEntity) {
    reminderId = item?.id || null; query("reminderForm").hidden = false; query("reminderError").textContent = "";
    query<HTMLInputElement>("reminderEnabled").checked = item ? !!item.enabled : true;
    const today = new Date(); const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const schedule = item ? scheduleSchema.parse(item.schedule) : scheduleSchema.parse({ repeat: "once", startDate: localDate, times: ["08:00"], zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    query<HTMLInputElement>("reminderTitle").value = item?.title || ""; query<HTMLInputElement>("reminderDate").value = schedule.startDate;
    reminderAlertEditor?.element.remove();
    reminderAlertEditor = createAlertPolicyEditor(schedule.alertPolicy);
    query("reminderWeekdays").after(reminderAlertEditor.element);
    renderReminderTimes([...schedule.times]); query<HTMLSelectElement>("reminderRepeat").value = schedule.repeat;
    query<HTMLInputElement>("reminderZone").value = schedule.zone; query<HTMLInputElement>("reminderMonthDay").value = String(schedule.monthDay);
    query<HTMLInputElement>("reminderInterval").value = String(schedule.intervalDays);
    for (const input of query("reminderWeekdays").querySelectorAll<HTMLInputElement>("input")) input.checked = schedule.days.includes(Number(input.value));
    recurrenceFields(); query("reminderTitle").focus();
  }
  query("newReminder").onclick = () => openReminder(); query("cancelReminderEdit").onclick = () => { query("reminderForm").hidden = true; reminderId = null; };
  query<HTMLFormElement>("reminderForm").onsubmit = (event) => {
    event.preventDefault();
    try {
      const title = query<HTMLInputElement>("reminderTitle").value.trim(); if (!title) throw new Error("Укажите название");
      const alertPolicy = reminderAlertEditor?.read();
      const schedule = scheduleSchema.parse({ repeat: query<HTMLSelectElement>("reminderRepeat").value, startDate: query<HTMLInputElement>("reminderDate").value,
        times: readReminderTimes(), ...(alertPolicy ? { alertPolicy } : {}), zone: query<HTMLInputElement>("reminderZone").value,
        days: [...query("reminderWeekdays").querySelectorAll<HTMLInputElement>("input:checked")].map((input) => Number(input.value)),
        monthDay: Number(query<HTMLInputElement>("reminderMonthDay").value), intervalDays: Number(query<HTMLInputElement>("reminderInterval").value) });
      if ((schedule.repeat === "weekly" || schedule.repeat === "biweekly") && !schedule.days.length) throw new Error("Выберите хотя бы один день недели");
      if (!nextOccurrences(schedule, Date.now()).length) throw new Error("Выберите будущее время");
      const id = reminderId || crypto.randomUUID();
      const order = reminderId ? undefined : initialManualOrder(all().filter((entity) => entity.kind === "reminder" && !entity.deletedAt));
      repo.patch(id, "reminder", { title, schedule, enabled: query<HTMLInputElement>("reminderEnabled").checked, deletedAt: 0, ...(order === undefined ? {} : { manualOrder: order }) });
      query("reminderForm").hidden = true; reminderId = null;
    } catch (error) { query("reminderError").textContent = error instanceof Error ? error.message : "Проверьте расписание"; }
  };
  function renderReminders() {
    const search = query<HTMLInputElement>("reminderSearch").value.trim().toLocaleLowerCase(); const list = query("reminderList"); list.replaceChildren();
    const now = Date.now(), entities = all();
    const reminders = manualSort(entities.filter(item => item.kind === "reminder" && !item.occurrence && active(item) && (item.title || "").toLocaleLowerCase().includes(search)));
    const completed = new Set(entities.filter(item => item.kind === "occurrence" && item.state === "done").map(item => String(item.reminderId) + ":" + item.at));
    const snoozes = new Map<string, number>();
    for (const entry of entities) {
      const until = Number(entry.snoozeUntil), id = String(entry.reminderId || "");
      if (entry.kind === "occurrence" && entry.state === "snoozed" && until > now && id) snoozes.set(id, Math.min(until, snoozes.get(id) ?? Infinity));
    }
    const dates = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });
    const groups = new Map<string, HTMLElement>();
    const done = document.createElement("details");
    done.className = "completed";
    const summary = document.createElement("summary");
    done.append(summary);
    let doneCount = 0;
    const records = reminders.map(item => {
      const parsed = scheduleSchema.safeParse(item.schedule);
      if (!parsed.success) return { item, at: undefined, finished: false, overdue: false };
      const schedule = parsed.data;
      let earliest: number | undefined, next: number | undefined;
      try {
        if (schedule.repeat === "once") earliest = schedule.onceAt ?? nextOccurrences(schedule, Date.parse(schedule.startDate) - 36 * 3600_000, 1)[0];
        next = nextOccurrences(schedule, now, 12).find(at => !completed.has(item.id + ":" + at));
      } catch { /* Keep invalid imported schedules available for editing. */ }
      const snoozed = snoozes.get(item.id);
      const past = earliest && earliest < now ? earliest : undefined;
      const finished = !!past && completed.has(item.id + ":" + past);
      const at = snoozed ? Math.min(next ?? Infinity, snoozed) : past || next;
      return { item, at, finished, overdue: !!past && !finished && !snoozed && !!item.enabled };
    }).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
    for (const { item, at, finished, overdue } of records) {
      const row = document.createElement("article"); row.className = "organizer-row reminder-row";
      row.dataset.entityId = item.id;
      row.dataset.orderRow = ""; row.dataset.orderGroup = String(at ?? "unscheduled");
      row.tabIndex = 0; row.setAttribute("aria-keyshortcuts", "Control+ArrowUp Control+ArrowDown");
      const heading = document.createElement("div"); heading.className = "organizer-item-heading reminder-heading";
      const open = button(item.title || "Напоминание", () => openReminder(item), `Изменить напоминание: ${item.title || "Без названия"}`);
      open.className = "reminder-open";
      const time = at ? new Date(at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "";
      const body = document.createElement("div"); body.className = "organizer-item-copy";
      const parsed = scheduleSchema.safeParse(item.schedule);
      const additional = parsed.success ? Math.max(0, new Set(parsed.data.times).size - 1) : 0;
      const detail = text("span", !item.enabled ? "Приостановлено" : time && additional ? time + " · ещё " + additional : time);
      if (time && item.enabled && additional && parsed.success) detail.title = "По расписанию: " + parsed.data.times.join(", ");
      detail.className = "reminder-row-detail";
      open.append(detail);
      body.append(open);
      heading.append(body);
      const menu = document.createElement("details"); menu.className = "note-menu list-menu";
      const trigger = document.createElement("summary"); trigger.textContent = "⋯"; trigger.setAttribute("aria-label", "Действия с напоминанием");
      const commands = document.createElement("div");
      commands.append(button("Удалить", async () => { const scope = repo.scopeUid(); if (await confirmRemoval("напоминание", item.title || "") && scope === repo.scopeUid()) repo.patch(item.id, "reminder", { deletedAt: Date.now(), enabled: false }); }, "Удалить напоминание"));
      menu.append(trigger, commands); heading.append(menu); row.append(heading);
      if (finished) { done.append(row); doneCount++; continue; }
      const date = at ? new Date(at) : undefined;
      const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1);
      const key = !item.enabled ? "Приостановлены" : overdue ? "Просрочены" : !date ? "Без ближайшей даты" :
        date.toDateString() === new Date(now).toDateString() ? "Сегодня" : date.toDateString() === tomorrow.toDateString() ? "Завтра" : dates.format(date);
      let group = groups.get(key);
      if (!group) { group = document.createElement("section"); group.className = "reminder-date-group"; group.append(text("h2", key)); list.append(group); groups.set(key, group); }
      group.append(row);
    }
    for (const group of groups.values()) { group.dataset.sortDisabled = String(!!search); bindManualReorder(group, renderReminders); }
    if (doneCount) { summary.textContent = "Завершённые · " + doneCount; list.append(done); }
    if (!reminders.length) list.append(text("p", search ? "Ничего не найдено" : "Напоминаний пока нет"), search ? button("Сбросить поиск", () => { query<HTMLInputElement>("reminderSearch").value = ""; renderReminders(); }) : button("Создать напоминание", () => query("newReminder").click()));
    list.dataset.sortDisabled = String(!!search);

  }
  disclosureSearch("toggleReminderSearch", "reminderSearch");
  query("reminderSearch").oninput = renderReminders;
  const notificationActions = setupOrganizerNotifications(repo, notificationControl, (message) => {
    query("notificationStatus").textContent = message;
    if (/ошиб|не удалось|запрещ|задерж|пока не подключён|проверьте/i.test(message)) query("notificationStatus").classList.add("is-warning");
    else query("notificationStatus").classList.remove("is-warning");
  }, (id) => {
    if (id.startsWith("habit:")) { bridge.switchView("habits"); return; }
    if (id.startsWith("calendar:")) {
      bridge.switchView("calendar");
      window.dispatchEvent(new CustomEvent("segodnya-open-calendar-event", { detail: { id: id.split(":")[1] } }));
      return;
    }
    const item = all().find((entity) => entity.kind === "reminder" && entity.id === id && !entity.deletedAt);
    bridge.switchView("reminders"); if (item) openReminder(item);
  }, getToken, bridge.show);
  const notificationButton = query<HTMLButtonElement>("enableNotifications");
  async function renderNotificationToggle() {
    let permitted = false;
    try {
      if (Capacitor.isNativePlatform()) { const status = await nativeNotificationDiagnostics(); permitted = status.notificationsAllowed && status.appNotificationsEnabled !== false; }
      else permitted = "Notification" in window && Notification.permission === "granted";
    } catch { permitted = false; }
    const active = notificationControl.ready && notificationControl.enabled && permitted;
    notificationButton.textContent = active ? "🔔" : "🔕";
    notificationButton.title = active ? "Выключить уведомления" : "Включить уведомления";
    notificationButton.setAttribute("aria-label", notificationButton.title);
    notificationButton.setAttribute("aria-pressed", String(active));
    if (!notificationControl.ready) query("notificationStatus").textContent = "Проверяем настройки уведомлений…";
    else if (!notificationControl.enabled) query("notificationStatus").textContent = "Уведомления выключены";
    else if (!permitted) query("notificationStatus").textContent = Capacitor.isNativePlatform()
      ? "Разрешите уведомления в настройках Android"
      : "Notification" in window && Notification.permission === "denied"
        ? "Уведомления заблокированы браузером. Разрешите их в настройках сайта"
        : "Разрешите уведомления для этого сайта в браузере";
  }
  notificationControl.addEventListener("change", () => { void renderNotificationToggle(); });
  notificationControl.addEventListener("ready", () => { void renderNotificationToggle(); });
  notificationButton.onclick = () => {
    void (async () => {
      let permitted = false;
      try {
        if (Capacitor.isNativePlatform()) { const status = await nativeNotificationDiagnostics(); permitted = status.notificationsAllowed && status.appNotificationsEnabled !== false; }
        else permitted = "Notification" in window && Notification.permission === "granted";
      } catch { permitted = false; }
      if (notificationControl.enabled && permitted && !confirm("Выключить все уведомления?")) return;
      const message = notificationControl.enabled && permitted
        ? await notificationActions.disable()
        : await notificationActions.enable();
      query("notificationStatus").textContent = message;
      await renderNotificationToggle();
    })().catch((error: unknown) => { query("notificationStatus").textContent = error instanceof Error ? error.message : "Не удалось изменить настройку уведомлений"; });
  };
  query("checkNotificationState").onclick = () => { void nativeNotificationDiagnostics().then((status) => {
    const next = Number(status.nextAlarmAt || 0), nextText = next > Date.now() ? new Date(next).toLocaleString("ru") : "нет ближайшего будильника";
    const resultLabels: Record<string, string> = { schedule_updated: "расписание обновлено", receiver_fired: "приёмник вызван, проверка продолжается", posted_to_android: "передано Android для показа", posted_state_not_saved: "передано Android, отметка защиты от повтора не сохранена", duplicate_suppressed: "повтор подавлен защитой от дублей", notifications_disabled: "уведомления выключены в системных настройках", notification_channel_disabled: "канал напоминаний выключен", too_late_after_alarm: "событие пришло позже допустимого окна", notification_post_denied: "Android запретил отправку уведомления", invalid_alarm_payload: "ошибка параметров будильника", alarm_delivery_failed: "ошибка обработки будильника" };
    const failureLabels: Record<string, string> = { exact_alarm_permission_denied: "нет разрешения на точный будильник", alarm_manager_rejected_schedule: "AlarmManager отклонил расписание", schedule_failed: "ошибка планирования", notifications_permission_denied: "нет разрешения на уведомления" };
    const channel = status.notificationChannelExists === false ? "не создан" : status.notificationChannelImportance === 0 ? "выключен" : `уровень ${status.notificationChannelImportance ?? "неизвестен"}`;
    const result = status.lastNotificationResult ? resultLabels[status.lastNotificationResult] || "зафиксирован технический результат" : "срабатываний пока нет";
    const failure = status.lastScheduleFailureReason ? failureLabels[status.lastScheduleFailureReason] || "последняя ошибка планирования" : "нет";
    query("notificationDiagnosticState").textContent = `Разрешение приложения: ${status.notificationsAllowed && status.appNotificationsEnabled !== false ? "да" : "нет"}. Канал «Напоминания»: ${channel}. Точные будильники: ${status.exactAlarmsAllowed ? "разрешены" : "не разрешены (возможна задержка)"}. Заявлено Android расписаний: ${status.scheduledCount || 0}. Попыток планирования: ${status.scheduleAttemptCount || 0}. Ошибок планирования: ${status.scheduleErrorCount || 0}; причина: ${failure}. Ближайшее: ${nextText}. Последний вызов приёмника: ${status.lastAlarmFiredAt ? new Date(status.lastAlarmFiredAt).toLocaleString("ru") : "не зафиксирован"}. Последняя отправка в Android: ${status.lastNotificationPostedAt ? new Date(status.lastNotificationPostedAt).toLocaleString("ru") : "не подтверждена"}; результат: ${result}.`;
  }).catch(() => { query("notificationDiagnosticState").textContent = "Не удалось прочитать состояние Android-уведомлений."; }); };
  if (Capacitor.getPlatform() === "android") {
    const allowExactAlarms = query("allowExactAlarms");
    const refreshExactAlarmPermission = async () => {
      const status = await nativeNotificationDiagnostics();
      allowExactAlarms.hidden = status.exactAlarmsAllowed;
    };
    allowExactAlarms.onclick = () => { void openExactAlarmSettings().then(refreshExactAlarmPermission).catch(() => {
      query("notificationStatus").textContent = "Разрешите точные будильники в настройках Android для приложения «Сегодня».";
    }); };
    const refreshPermission = () => { void refreshExactAlarmPermission().catch(() => {}); };
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshPermission(); });
    refreshPermission();
  }
  if (!Capacitor.isNativePlatform()) document.querySelector<HTMLElement>(".notification-diagnostics")!.hidden = true;
  function refresh() { renderTodayContext(); focus.refresh(); renderHabits(); refreshCategories(); renderNotes(); renderReminders(); decorateTasks(); renderQuickSections(); applyWebOrder(); window.dispatchEvent(new Event("segodnya-subtasks-updated")); }
  repo.addEventListener("change", refresh);
  let navPreferenceUid = "";
  repo.addEventListener("status", () => {
    const uid = repo.scopeUid();
    if (!uid || repo.status !== "Синхронизировано" || navPreferenceUid === uid) return;
    navPreferenceUid = uid;
    for (const id of [mobilePrefId, webPrefId]) {
      const stored = localPreference(id);
      if (stored !== undefined && preference(id) === undefined) savePreference(id, stored);
    }
  });
  repo.addEventListener("persistence", () => { if (repo.localStatus.startsWith("Не удалось")) { clearNoteSavedStatus(); noteUnsaved = true; query("noteSaveStatus").hidden = false; query("noteSaveStatus").textContent = repo.localStatus; } });
  window.addEventListener("beforeunload", (event) => { if (noteUnsaved || repo.localStatus.startsWith("Сохраняем")) { event.preventDefault(); event.returnValue = ""; } });
  repo.addEventListener("status", () => { syncStatus.textContent = `${repo.status}${repo.error ? `: ${repo.error}` : ""}`; window.dispatchEvent(new CustomEvent("segodnya-organizer-status", { detail: { status: repo.status, error: repo.error } })); });

  // Move subtasks out of task.steps: 1.0.6 normalizes task steps and drops
  // unknown nested fields, while assignment records survive its wire roundtrip.
  function migrateNestedSubtasks(tasks: Task[]): Task[] {
    let changed = false, needsStrip = false;
    const migrated = tasks.map((task) => ({ ...task, steps: task.steps?.map((step) => {
      if (Array.isArray(step.children)) needsStrip = true;
      for (const child of step.children || []) {
        changed = true;
        const id = `subtask:${task.id}:${step.id}:${child.id}`;
        if (!repo.entities().some((item) => item.id === id)) repo.patch(id, "assignment", {
          organizerFeature: "subtask", subtaskTaskId: String(task.id), stepId: step.id,
          subtaskId: child.id, subtaskText: child.text, done: !!child.done, manualOrder: child.order,
        });
      }
      if (!Array.isArray(step.children)) return step;
      const { children: _children, ...safeStep } = step;
      return safeStep;
    }) }));
    if (!needsStrip) return tasks;
    if (changed) bridge.backup?.("Перед переносом подзадач в хранилище организатора");
    return migrated;
  }
  const legacyTasks = bridge.getState().tasks;
  const migratedTasks = migrateNestedSubtasks(legacyTasks);
  if (migratedTasks !== legacyTasks) bridge.replaceTasks?.(migratedTasks);
  refresh();
  return {
    repository: repo,
    quickEntry: {
      event() {
        bridge.switchView("calendar");
        calendar.openEvent();
      },
      note() {
        bridge.switchView("notes");
        // Reuse the in-progress editor rather than creating a second blank record.
        if (!query("noteEditor").hidden) query("noteTitle").focus();
        else openNewNote();
      },
      reminder() {
        bridge.switchView("reminders");
        if (!query("reminderForm").hidden) query("reminderTitle").focus();
        else openReminder();
      },
    },
    migrateNestedSubtasks,
    bindSubtaskReorder(list: HTMLElement, save: (ids: string[], group: string) => void) {
      bindManualReorder(list, () => {}, persistManualOrder, save);
    },
    reorderNestedSubtasks(taskId: string | number, stepId: string, ids: string[]) {
      const records = repo.entities().filter(item => item.organizerFeature === "subtask" && item.subtaskTaskId === String(taskId)
        && item.stepId === stepId && !item.deletedAt);
      if (ids.length !== records.length || new Set(ids).size !== ids.length) return;
      const ordered = ids.map(id => records.find(item => item.subtaskId === id));
      if (ordered.some(item => !item)) return;
      repo.patchMany(ordered.flatMap((item, manualOrder) => item && item.manualOrder !== manualOrder
        ? [{ id: item.id, kind: item.kind, values: { manualOrder } }] : []));
    },
    openFocus: focus.link,
    getSubtasks(taskId: string | number, stepId: string) {
      return repo.entities().filter((item) => item.kind === "assignment" && item.organizerFeature === "subtask" && String(item.subtaskTaskId) === String(taskId) && item.stepId === stepId && !item.deletedAt)
        .sort((a, b) => Number(a.manualOrder || 0) - Number(b.manualOrder || 0)).map((item) => ({ id: String(item.subtaskId || item.id), text: String(item.subtaskText || ""), done: !!item.done, order: Number(item.manualOrder || 0) }));
    },
    addSubtask(taskId: string | number, stepId: string, text: string) {
      const value = text.trim(); if (!value || value.length > 500) return false;
      const id = crypto.randomUUID();
      const order = this.getSubtasks(taskId, stepId).length;
      repo.patch(`subtask:${taskId}:${stepId}:${id}`, "assignment", { organizerFeature: "subtask", subtaskTaskId: String(taskId), stepId, subtaskId: id, subtaskText: value, done: false, manualOrder: order, deletedAt: 0 });
      return true;
    },
    setSubtaskDone(taskId: string | number, stepId: string, subtaskId: string, done: boolean) {
      return this.updateSubtask(taskId, stepId, subtaskId, { done });
    },
    updateSubtask(taskId: string | number, stepId: string, subtaskId: string, changes: { subtaskText?: string; done?: boolean; deletedAt?: number }) {
      const item = repo.entities().find((candidate) => candidate.kind === "assignment" && candidate.organizerFeature === "subtask" && String(candidate.subtaskTaskId) === String(taskId) && candidate.stepId === stepId && candidate.subtaskId === subtaskId && !candidate.deletedAt);
      if (!item) return false;
      repo.patch(item.id, "assignment", changes);
      return true;
    },
    setNotificationStatus(message: string) { query("notificationStatus").textContent = message; },
    async connect(uid: string | null) {
      noteId = null; noteBaseBody = ""; query("notesView").classList.remove("note-editing"); reminderId = null; query("noteEditor").hidden = true; query("reminderForm").hidden = true;
      const transfer = !!uid && !repo.scopeUid() && repo.snapshot().entities.length > 0 && confirm("Добавить локальные данные органайзера в этот Google-аккаунт? Локальная защитная копия будет сохранена.");
      if (transfer) repo.backup("Перед подключением Google");
      await repo.connect(database, uid, transfer); notificationControl.connect(database, uid); categoryFilter = localStorage.getItem(`segodnya_category_filter:${uid || "guest"}`) || ""; refresh();
    },
    exportData(): OrganizerState { return repo.snapshot(); },
    diagnostics() { return { counters: { ...repo.counters }, ...repo.syncDiagnostics(), errorPresent: !!repo.error }; },
    async flushLocalStorage() { await repo.flushLocalStorage(); },
    async importDataAndWait(value: unknown) { await repo.importAndWait(value); },
    notificationState() { return { enabled: notificationControl.enabled, ready: notificationControl.ready, uid: notificationControl.accountUid }; },
    setNotificationEnabled(value: boolean) { return notificationControl.setEnabled(value); },
    validateData(value: unknown) { return parseOrganizer(value); },
    importData(value: unknown) { repo.import(value); },
  };
}
