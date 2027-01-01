import { installOrganizerAndroidBack } from "./androidBack";
import { confirmRemoval } from "./confirmRemoval";
import { OrganizerRepository } from "./repository";
import { calendarEventReminders } from "./schedule";
import { isCalendarEvent, type OrganizerEntity } from "./domain";

const keyOf = (d: Date) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const fromKey = (s: string) => { const p = s.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const weekStart = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
type Mode = "week" | "month" | "day";
const colors = [["Синий", "#5873a1"], ["Зелёный", "#588263"], ["Оранжевый", "#b6793c"], ["Красный", "#a9514d"], ["Серый", "#777d77"], ["Бирюзовый", "#478585"], ["Фиолетовый", "#80669a"]];
const offsets: Array<[number, string]> = [[0, "В момент начала"], [5, "5 минут"], [15, "15 минут"], [30, "30 минут"], [60, "1 час"], [120, "2 часа"], [1440, "1 день"], [2880, "2 дня"]];

export type CalendarTask = { id: string | number; title: string; due?: string; time?: string; done?: boolean };
const projectionTask = Symbol("calendar-task");
type TimedTask = { [projectionTask]: CalendarTask; id: string; title: string; startDate: string; endDate: string; startTime: string; allDay: false; endTime?: never; color?: never; location?: never; note?: never };
type CalendarRow = OrganizerEntity | TimedTask;

export function mountCalendar(main: HTMLElement, repo: OrganizerRepository, taskBridge?: {
  tasks(): CalendarTask[]; openTask(id: string | number): void;
}) {
  const section = document.createElement("section"); section.id = "calendarView"; section.className = "view organizer-view calendar-view";
  const mobile = window.matchMedia("(max-width: 720px)");
  const modeButtons = (attribute: string) => {
    const labels: Record<Mode, string> = { day: "День", week: "Неделя", month: "Месяц" };
    return (attribute === "data-mode" ? ["week", "month", "day"] : ["day", "week", "month"])
      .map(key => `<button type="button" ${attribute}="${key}">${labels[key as Mode]}</button>`).join("");
  };
  section.innerHTML = `
    <div class="view-head"><h1>Календарь</h1><button id="newCalendarEvent" class="account-btn icon-create" type="button" aria-label="Новое событие" title="Новое событие">+</button></div>
    <div class="calendar-toolbar">
      <div class="calendar-modes calendar-desktop-modes" role="group" aria-label="Вид календаря">${modeButtons("data-mode")}</div>
      <div class="calendar-date-nav">
        <button type="button" id="calendarPrevious" aria-label="Предыдущий период">‹</button>
        <button type="button" id="calendarToday" aria-label="Сегодня" title="Сегодня"><span class="calendar-today-icon" aria-hidden="true">↶</span><span class="calendar-today-text">Сегодня</span></button>
        <button type="button" id="calendarNext" aria-label="Следующий период">›</button>
        <label class="calendar-period-picker"><span id="calendarPeriodTitle"></span><input id="calendarDatePicker" type="date" aria-label="Выбрать дату"></label>
      </div>
    </div>
      <div id="calendarMobileModes" class="calendar-modes calendar-mobile-modes" role="group" aria-label="Вид календаря">${modeButtons("data-calendar-mode")}</div>
    <div id="calendarCanvas"></div>
    <section id="calendarAgenda" class="calendar-agenda"></section>
    <div id="calendarMobileDock" class="calendar-mobile-dock" role="group" aria-label="Управление календарём">
      <div class="calendar-mobile-actions">
        <button id="calendarMobileToday" type="button">Сегодня</button>
        <label class="calendar-mobile-date"><span aria-hidden="true">К дате</span><input id="calendarMobileDatePicker" type="date" aria-label="Выбрать дату"></label>
        <button id="calendarMobileNew" type="button" aria-label="Новое событие" title="Новое событие">+</button>
      </div>
    </div>
    <dialog id="calendarEventDialog" class="organizer-more calendar-event-dialog" aria-labelledby="calendarEditorTitle">
      <form id="calendarEventForm">
        <header class="calendar-editor-head">
          <button id="calendarClose" class="account-btn note-close" type="button" aria-label="Закрыть">×</button>
          <h2 id="calendarEditorTitle">Новое событие</h2>
          <button id="deleteCalendarEvent" type="button" class="account-btn danger-action" aria-label="Удалить событие" title="Удалить событие" hidden>⌫</button>
          <button type="submit" class="account-btn primary-account calendar-editor-save" aria-label="Сохранить">Сохранить</button>
        </header>
        <label>Название<textarea id="eventTitle" rows="2" required maxlength="10000" autocomplete="off"></textarea></label>
        <label>Дата<input id="eventStartDate" type="date" aria-label="Дата начала" required></label>
        <label class="calendar-all-day"><input id="eventAllDay" type="checkbox"> Весь день</label>
        <div id="eventTimeFields" class="calendar-event-dates">
          <label>Время начала<input id="eventStartTime" type="time"></label>
          <label>Время окончания<input id="eventEndTime" type="time"></label>
        </div>
        <label class="calendar-quick-reminder">Напоминание
          <select id="eventQuickReminder" aria-label="Напоминание">
            <option value="none">Без напоминания</option>
            ${offsets.map(([n, name]) => `<option value="${n}">${n === 0 ? name : `За ${name}`}</option>`).join("")}
            <option value="multiple" disabled hidden>Настроено несколько интервалов</option>
            <option value="custom">Другие интервалы…</option>
          </select>
        </label>
        <details id="calendarAdvanced">
          <summary>Дополнительные настройки</summary>
          <div class="calendar-advanced-fields">
            <label>Дата окончания<input id="eventEndDate" type="date"></label>
            <label>Место<input id="eventLocation" maxlength="2000"></label>
            <label>Описание<textarea id="eventNote" maxlength="200000"></textarea></label>
            <label>Цвет<select id="eventColor"></select></label>
            <fieldset class="calendar-reminder-picker" id="eventReminderPicker"><legend>Напомнить</legend>
              <div id="eventReminderChoices"></div>
              <label>Свой интервал, минут<input id="eventCustomReminder" type="number" min="0" max="525600" inputmode="numeric"></label>
              <button id="addCustomEventReminder" type="button" class="account-btn">Добавить интервал</button>
              <div id="eventSelectedReminders" aria-live="polite"></div>
              <label id="allDayNotifyField">Время уведомления<input id="eventAllDayNotifyTime" type="time" value="09:00"></label>
            </fieldset>
            <label>Часовой пояс<input id="eventZone"></label>
          </div>
        </details>
        <p id="calendarEventError" role="alert"></p>

      </form>
    </dialog>
    <dialog id="calendarDraftDialog" class="organizer-more calendar-draft-dialog" aria-labelledby="calendarDraftTitle">
      <h2 id="calendarDraftTitle">Сохранить изменения?</h2>
      <div class="calendar-draft-actions">
        <button id="calendarKeepEditing" type="button" class="account-btn" autofocus>Продолжить редактирование</button>
        <button id="calendarDiscardDraft" type="button" class="account-btn">Выйти без сохранения</button>
        <button id="calendarSaveDraft" type="button" class="account-btn primary-account">Сохранить и закрыть</button>
      </div>
    </dialog>`;
  main.append(section);
  const dock = section.querySelector<HTMLElement>("#calendarMobileDock")!;
  const nav = document.querySelector<HTMLElement>(".mobile-nav");
  // Anchor to the app bar itself, including its system inset. Both controls
  // move together when WebView restores its viewport on keyboard dismissal.
  nav?.prepend(dock);
  const q = <T extends HTMLElement>(id: string) => {
    const e = section.querySelector<T>("#" + id) ?? dock.querySelector<T>("#" + id);
    if (!e) throw new Error("Missing calendar element " + id);
    return e;
  };
  const title = q("calendarPeriodTitle"), canvas = q("calendarCanvas"), agenda = q("calendarAgenda"), dialog = q<HTMLDialogElement>("calendarEventDialog");
  const scope = () => repo.scopeUid() ? "account:" + encodeURIComponent(repo.scopeUid()!) : "guest";
  const defaultMode: Mode = mobile.matches ? "day" : "week";
  let date = new Date(), mode = (localStorage.getItem("segodnya_calendar_mode:" + scope()) || defaultMode) as Mode, editingId: string | null = null, selectedOffsets: number[] = [];
  if (!["week", "month", "day"].includes(mode)) mode = defaultMode;
  const modeControls = section.querySelectorAll<HTMLButtonElement>("[data-mode],[data-calendar-mode]");
  const modeOf = (b: HTMLButtonElement) => (b.dataset.mode || b.dataset.calendarMode) as Mode;
  const events = () => repo.entities().filter(e => e.kind === "assignment" && isCalendarEvent(e) && !e.deletedAt).sort((a, b) => (String(a.startDate) + String(a.startTime || "")).localeCompare(String(b.startDate) + String(b.startTime || "")));
  const entries = (): CalendarRow[] => {
    const tasks = (taskBridge?.tasks() ?? []).flatMap((t): TimedTask[] =>
      !t.done && t.due && t.time && /^\d{4}-\d{2}-\d{2}$/.test(t.due) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t.time)
        ? [{ [projectionTask]: t, id: "task:" + t.id, title: t.title, startDate: t.due, endDate: t.due, startTime: t.time, allDay: false }] : []);
    return [...events(), ...tasks];
  };
  const overlaps = (e: CalendarRow, day: string) => String(e.startDate) <= day && String(e.endDate) >= day;
  const labelDate = (key: string, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) => fromKey(key).toLocaleDateString("ru-RU", opts);
  function eventCard(e: CalendarRow, day: string, compact = false) {
    const b = document.createElement("button"); b.type = "button"; b.className = compact ? "calendar-event calendar-event-preview" : "calendar-event"; b.style.setProperty("--event-color", String(e.color || colors[0][1]));
    const when = e.allDay ? (compact ? "День" : "Весь день") : String(e.startTime || "") + (!compact && e.endTime ? "–" + e.endTime : "");
    b.innerHTML = '<span class="calendar-event-time">' + esc(when) + '</span><span class="calendar-event-name">' + esc(String(e.title || "Событие")) + '</span>' + (!compact && e.location ? '<span class="calendar-event-location">' + esc(String(e.location)) + "</span>" : "");
    b.setAttribute("aria-label", [String(e.title || "Событие"), e.allDay ? "Весь день" : when, labelDate(day)].filter(Boolean).join(", "));
    if (!compact && (e.location || e.note)) b.setAttribute("aria-description", [e.location, e.note].filter(Boolean).join(". "));
    if (!compact && e.note) { const note = document.createElement("span"); note.className = "calendar-event-location"; note.textContent = String(e.note); b.append(note); }
    if (projectionTask in e) {
      b.classList.add("calendar-task");
      b.setAttribute("aria-label", ["Дело", e.title, when, labelDate(day)].join(", "));
      const badge = document.createElement("span"); badge.className = "calendar-task-badge"; badge.textContent = "Дело";
      b.querySelector(".calendar-event-name")?.prepend(badge);
      b.onclick = () => taskBridge?.openTask(e[projectionTask].id);
    } else b.onclick = () => { if (compact) selectDay(day); openEvent(e); };
    return b;
  }
  function selectDay(key: string) {
    date = fromKey(key); render();
    canvas.querySelector<HTMLButtonElement>('button[data-date="' + key + '"]')?.focus({ preventScroll: true });
  }
  function dayEvents(items: CalendarRow[], key: string) {
    return items.filter(e => overlaps(e, key)).sort((a, b) =>
      Number(!a.allDay && !!a.startTime) - Number(!b.allDay && !!b.startTime) ||
      String(a.startTime || "").localeCompare(String(b.startTime || "")) || a.id.localeCompare(b.id));
  }
  function entryCounts(items: CalendarRow[]): string {
    const taskCount = items.filter(item => projectionTask in item).length;
    return ". Событий: " + (items.length - taskCount) + (taskCount ? ", дел: " + taskCount : "");
  }
  function render() {
    modeControls.forEach(b => {
      const active = modeOf(b) === mode;
      b.classList.toggle("active", active); b.setAttribute("aria-pressed", String(active));
    });
    const selected = keyOf(date), today = keyOf(new Date()), items = entries();
    q<HTMLInputElement>("calendarDatePicker").value = selected;
    q<HTMLInputElement>("calendarMobileDatePicker").value = selected;
    q("calendarToday").hidden = selected === today;
    canvas.hidden = mode === "day";
    if (mode === "week") {
      const start = weekStart(date), end = addDays(start, 6), grid = document.createElement("div");
      grid.className = "calendar-week-grid";
      for (let i = 0; i < 7; i++) {
        const day = addDays(start, i), key = keyOf(day), col = document.createElement("div");
        col.className = "calendar-day-column";
        col.classList.toggle("is-selected", key === selected);
        col.classList.toggle("is-weekend", i >= 5);
        const found = dayEvents(items, key);
        const head = document.createElement("button"); head.type = "button"; head.className = "calendar-day-heading";
        head.innerHTML = "<span>" + ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"][i] + "</span><b>" + day.getDate() + "</b>";
        head.dataset.date = key; head.setAttribute("aria-label", labelDate(key) + entryCounts(found));
        head.setAttribute("aria-pressed", String(key === selected));
        if (key === today) head.setAttribute("aria-current", "date");
        const count = document.createElement("span");
        count.className = "calendar-strip-count";
        count.setAttribute("aria-hidden", "true");
        count.textContent = found.length ? (found.length > 99 ? "99+" : String(found.length)) : "·";
        head.append(count);
        head.onclick = () => selectDay(key); col.append(head);
        found.slice(0, 3).forEach(e => col.append(eventCard(e, key, true)));
        if (found.length > 3) {
          const more = document.createElement("button"); more.type = "button"; more.className = "calendar-more-events";
          more.textContent = "+" + (found.length - 3);
          more.setAttribute("aria-label", "Все события: " + labelDate(key));
          more.onclick = () => { selectDay(key); q("calendarAgendaTitle").focus(); };
          col.append(more);
        }
        grid.append(col);
      }
      canvas.replaceChildren(grid);
      title.textContent = labelDate(keyOf(start), { day: "numeric", month: "long", ...(start.getFullYear() !== end.getFullYear() ? { year: "numeric" } : {}) }) +
        " — " + labelDate(keyOf(end), { day: "numeric", month: "long", ...(end.getFullYear() === new Date().getFullYear() ? {} : {year: "numeric"}) });
    } else if (mode === "month") {
      const first = new Date(date.getFullYear(), date.getMonth(), 1), start = weekStart(first), grid = document.createElement("div"); grid.className = "calendar-month-grid";
      ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].forEach(day => { const w = document.createElement("div"); w.className = "calendar-weekday"; w.textContent = day; grid.append(w); });
      const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
      const cellCount = 7 * Math.ceil((((first.getDay() + 6) % 7) + last.getDate()) / 7);
      for (let i = 0; i < cellCount; i++) {
        const day = addDays(start, i), key = keyOf(day), found = items.filter(e => overlaps(e, key)), cell = document.createElement("button"); cell.type = "button"; cell.className = "calendar-month-day";
        if (day.getMonth() !== date.getMonth()) cell.classList.add("is-outside"); if (key === keyOf(new Date())) cell.classList.add("is-today");
        const num = document.createElement("b"); num.textContent = String(day.getDate()); cell.append(num);
        const marks = document.createElement("span"); marks.className = "calendar-month-events";
        found.slice(0, 3).forEach(e => { const marker = document.createElement("span"); marker.className = "calendar-month-event"; marker.style.setProperty("--event-color", String(e.color || colors[0][1])); marker.textContent = (projectionTask in e ? "Дело: " : "") + String(e.title || "Событие"); marks.append(marker); });
        if (found.length > 3) { const more = document.createElement("small"); more.textContent = "+" + (found.length - 3); marks.append(more); }
        cell.append(marks); cell.setAttribute("aria-label", labelDate(key) + entryCounts(found)); cell.dataset.date = key; cell.classList.toggle("is-selected", key === selected); cell.setAttribute("aria-pressed", String(key === selected)); if (key === today) cell.setAttribute("aria-current", "date"); cell.onclick = () => selectDay(key); grid.append(cell);
      }
      canvas.replaceChildren(grid); title.textContent = first.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    } else {
      canvas.replaceChildren(); title.textContent = labelDate(selected);
    }
    const head = document.createElement("h2"); head.id = "calendarAgendaTitle";
    head.textContent = labelDate(selected); head.tabIndex = -1; head.hidden = mode === "day";
    const list = document.createElement("div"); list.className = "calendar-day-list";
    const found = dayEvents(items, selected);
    if (found.length) found.forEach(e => list.append(eventCard(e, selected)));
    else {
      const empty = document.createElement("p"); empty.className = "calendar-empty";
      empty.textContent = "На этот день ничего не запланировано"; list.append(empty);
    }
    agenda.replaceChildren(head, list);
  }
  function setMode(next: Mode) { mode = next; localStorage.setItem("segodnya_calendar_mode:" + scope(), mode); render(); }
  function move(amount: number) {
    if (mode === "month") {
      const first = new Date(date.getFullYear(), date.getMonth() + amount, 1);
      date = addDays(first, Math.min(date.getDate(), new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) - 1);
    } else date = addDays(date, mode === "week" ? amount * 7 : amount);
    render();
  }
  function renderOffsets() {
    q("allDayNotifyField").hidden = !q<HTMLInputElement>("eventAllDay").checked || !selectedOffsets.length;
    const quick = q<HTMLSelectElement>("eventQuickReminder");
    const active = quick.querySelector<HTMLOptionElement>("option[value=multiple]")!;
    active.textContent = selectedOffsets.length === 1 ? `Свой интервал: ${selectedOffsets[0]} мин` : `Интервалов: ${selectedOffsets.length}`;
    quick.value = !selectedOffsets.length ? "none" :
      selectedOffsets.length === 1 && offsets.some(([value]) => value === selectedOffsets[0]) ? String(selectedOffsets[0]) : "multiple";
    const list = q("eventReminderChoices"); list.replaceChildren();
    offsets.forEach(([n, name]) => {
      const label = document.createElement("label"); label.className = "calendar-reminder-option"; const checkbox = document.createElement("input");
      checkbox.type = "checkbox"; checkbox.value = String(n); checkbox.checked = selectedOffsets.includes(n); checkbox.onchange = () => { selectedOffsets = checkbox.checked ? [...new Set([...selectedOffsets, n])].sort((a, b) => a - b) : selectedOffsets.filter(x => x !== n); renderOffsets(); };
      label.append(checkbox, document.createTextNode(name)); list.append(label);
    });
    const selected = q("eventSelectedReminders"); selected.replaceChildren();
    selectedOffsets.filter(n => !offsets.some(([value]) => value === n)).forEach(n => { const b = document.createElement("button"); b.type = "button"; b.className = "calendar-reminder-chip"; b.textContent = n + " мин ×"; b.onclick = () => { selectedOffsets = selectedOffsets.filter(x => x !== n); renderOffsets(); }; selected.append(b); });
  }
  function openEvent(e?: OrganizerEntity) {
    editingId = e?.id || null; q("calendarEditorTitle").textContent = e ? "Редактирование события" : "Новое событие";
    q<HTMLInputElement>("eventTitle").value = String(e?.title || ""); q<HTMLInputElement>("eventStartDate").value = String(e?.startDate || keyOf(date)); q<HTMLInputElement>("eventEndDate").value = String(e?.endDate || e?.startDate || keyOf(date));
    q<HTMLInputElement>("eventAllDay").checked = e ? !!e.allDay : true; q<HTMLInputElement>("eventStartTime").value = String(e?.startTime || ""); q<HTMLInputElement>("eventEndTime").value = String(e?.endTime || "");
    q<HTMLInputElement>("eventZone").value = String(e?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"); q<HTMLInputElement>("eventAllDayNotifyTime").value = String(e?.allDayNotifyTime || "09:00");
    q<HTMLInputElement>("eventLocation").value = String(e?.location || ""); q<HTMLTextAreaElement>("eventNote").value = String(e?.note || "");
    const color = q<HTMLSelectElement>("eventColor");
    const savedColor = String(e?.color || colors[0][1]);
    const choices = colors.some(([, value]) => value === savedColor) ? colors : [...colors, ["Текущий цвет", savedColor]];
    color.replaceChildren(...choices.map(([name, value]) => new Option(name, value)));
    const updateColor = () => color.style.setProperty("--event-selected-color", color.value);
    color.value = savedColor;
    color.onchange = updateColor;
    updateColor();
    selectedOffsets = Array.isArray(e?.reminderOffsetsMinutes) ? [...new Set(e.reminderOffsetsMinutes.map(Number))] : [];
    q("calendarEventError").textContent = ""; q<HTMLButtonElement>("deleteCalendarEvent").hidden = !e;
    const advanced = q<HTMLDetailsElement>("calendarAdvanced");
    advanced.open = !!e && Boolean(e.location || e.note || e.endDate !== e.startDate || savedColor !== colors[0][1] || selectedOffsets.length || e.zone !== deviceZone());
    updateAllDay(); previousStart = q<HTMLInputElement>("eventStartDate").value; initialDraft = draft(); dialog.showModal();
  }
  function updateAllDay() {
    const allDay = q<HTMLInputElement>("eventAllDay").checked;
    q("eventTimeFields").hidden = allDay; q("allDayNotifyField").hidden = !allDay || !selectedOffsets.length;
    renderOffsets();
  }
  const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const draft = () => JSON.stringify([...q("calendarEventForm").querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input[id],textarea,select")].map(input =>
    input instanceof HTMLInputElement && input.type === "checkbox" ? input.checked : input.value).concat(JSON.stringify(selectedOffsets)));
  let initialDraft = "", previousStart = "";
  const confirmDraft = q<HTMLDialogElement>("calendarDraftDialog");
  const closeEditor = () => {
    if (confirmDraft.open) { confirmDraft.close(); return; }
    if (!dialog.open) return;
    if (draft() === initialDraft) dialog.close();
    else confirmDraft.showModal();
  };
  q("calendarKeepEditing").onclick = () => confirmDraft.close();
  q("calendarDiscardDraft").onclick = () => { confirmDraft.close(); dialog.close(); };
  q("calendarSaveDraft").onclick = () => { confirmDraft.close(); q<HTMLFormElement>("calendarEventForm").requestSubmit(); };
  installOrganizerAndroidBack(() => {
    if (!dialog.open) return false;
    closeEditor();
    return true;
  });
  q("newCalendarEvent").onclick = () => openEvent();
  q("calendarMobileNew").onclick = () => openEvent();
  q<HTMLSelectElement>("eventQuickReminder").onchange = () => {
    const input = q<HTMLSelectElement>("eventQuickReminder");
    if (input.value === "custom") {
      q<HTMLDetailsElement>("calendarAdvanced").open = true;
      renderOffsets();
      q<HTMLInputElement>("eventCustomReminder").focus();
      return;
    }
    // A single standard choice deliberately replaces the list; picking none clears it.
    selectedOffsets = input.value === "none" ? [] : [Number(input.value)];
    renderOffsets();
  };
  q("calendarClose").onclick = closeEditor;
  dialog.oncancel = event => { event.preventDefault(); closeEditor(); };
  q<HTMLInputElement>("eventStartDate").onchange = () => {
    const end = q<HTMLInputElement>("eventEndDate");
    const start = q<HTMLInputElement>("eventStartDate");
    if (end.value === previousStart) end.value = start.value;
    previousStart = start.value;
  };
  q("deleteCalendarEvent").onclick = async () => { const e = events().find(item => item.id === editingId), scope = repo.scopeUid(); if (!e || !await confirmRemoval("событие", e.title || "", "Будущие напоминания о событии будут отменены.") || scope !== repo.scopeUid()) return; repo.patch(e.id, "assignment", { deletedAt: Date.now() }); dialog.close(); };
  q("addCustomEventReminder").onclick = () => { const input = q<HTMLInputElement>("eventCustomReminder"), n = Number(input.value); if (!Number.isInteger(n) || n < 0 || n > 525600) { input.setCustomValidity("Введите интервал от 0 до 525600 минут"); input.reportValidity(); input.setCustomValidity(""); return; } selectedOffsets = [...new Set([...selectedOffsets, n])].sort((a, b) => a - b); input.value = ""; renderOffsets(); };
  q("eventAllDay").onchange = updateAllDay;
  q("calendarEventForm").onsubmit = event => {
    event.preventDefault();
    try {
      const titleValue = q<HTMLInputElement>("eventTitle").value.trim(), startDate = q<HTMLInputElement>("eventStartDate").value, endDate = q<HTMLInputElement>("eventEndDate").value || startDate, allDay = q<HTMLInputElement>("eventAllDay").checked;
      if (!titleValue || !startDate || !endDate) throw new Error("Укажите название и даты события");
      if (endDate < startDate) throw new Error("Дата окончания раньше даты начала");
      const startTime = q<HTMLInputElement>("eventStartTime").value, endTime = q<HTMLInputElement>("eventEndTime").value;
      if (!allDay && !startTime) throw new Error("Укажите время начала");
      if (!allDay && endDate === startDate && endTime && endTime < startTime) throw new Error("Время окончания раньше времени начала");
      const zone = q<HTMLInputElement>("eventZone").value.trim(); new Intl.DateTimeFormat("ru", { timeZone: zone });
      const editing = editingId ? events().find((item) => item.id === editingId) : undefined;
      const id = String(editing?.calendarEventId || crypto.randomUUID()), values = {
        title: titleValue, startDate, endDate, allDay, zone, startTime: allDay ? undefined : startTime, endTime: allDay ? undefined : endTime || undefined,
        allDayNotifyTime: q<HTMLInputElement>("eventAllDayNotifyTime").value || "09:00", location: q<HTMLInputElement>("eventLocation").value.trim(),
        note: q<HTMLTextAreaElement>("eventNote").value.trim(), color: q<HTMLSelectElement>("eventColor").value,
        reminderOffsetsMinutes: [...new Set(selectedOffsets)].sort((a, b) => a - b), deletedAt: 0,
      };
      if (selectedOffsets.length && !calendarEventReminders({ id, ...values }).length) throw new Error("Не удалось построить напоминания");
      const assignmentId = editingId || `calendar:${id}`;
      repo.patch(assignmentId, "assignment", { ...values, organizerFeature: !allDay && !endTime ? "calendarEventStartOnly" : "calendarEvent", calendarEventId: id });
      if (keyOf(date) < startDate || keyOf(date) > endDate) selectDay(startDate);
      dialog.close();
    } catch (error) { q("calendarEventError").textContent = error instanceof Error ? error.message : "Проверьте данные события"; }
  };
  modeControls.forEach(b => b.onclick = () => setMode(modeOf(b)));
  q("calendarPrevious").onclick = () => move(-1); q("calendarNext").onclick = () => move(1);
  const goToday = () => { date = new Date(); render(); };
  q("calendarToday").onclick = goToday;
  q("calendarMobileToday").onclick = goToday;
  for (const id of ["calendarDatePicker", "calendarMobileDatePicker"]) {
    const input = q<HTMLInputElement>(id);
    input.onchange = () => { if (input.value) { date = fromKey(input.value); render(); } };
  }
  window.addEventListener("segodnya-open-calendar-event", event => { const id = (event as CustomEvent<{ id: string }>).detail.id, e = events().find(item => item.id === id); if (e) { date = fromKey(String(e.startDate)); setMode("day"); openEvent(e); } });
  window.addEventListener("segodnya-view-changed", () => { if (section.classList.contains("active")) render(); });
  window.addEventListener("segodnya-task-saved", () => { if (section.classList.contains("active")) render(); });
  repo.addEventListener("change", render); render(); return { render, openEvent, showDate: selectDay };
}
