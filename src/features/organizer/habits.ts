import { createAlertPolicyEditor } from "./alertPolicyEditor";
import { confirmRemoval } from "./confirmRemoval";
import type { OrganizerRepository } from "./repository";
import type { OrganizerEntity } from "./domain";
import type { TaskBridge } from "./ui";
import { localDay, rulesOn, scheduledOn, shiftDay, startOfWeek, statusOn, summarizeHabit, habitPolicySchema, type HabitMark, type HabitPolicy, type HabitStatus } from "./habitSchedule";
import { readHabits, removeHabit, restartHabits, saveHabit, saveHabitMark, habitMarkId, type Habit } from "./habitsRepository";
import "./habits.css";

const statusLabels: Record<HabitStatus, string> = {
  done: "Выполнено", partial: "Частично", failed: "Не выполнено", skipped: "Пропуск",
  unmarked: "Нет отметки", unscheduled: "Не запланировано", paused: "Пауза", future: "Будущий день",
};
const symbols: Record<HabitStatus, string> = { done: "✓", partial: "◐", failed: "×", skipped: "–", unmarked: "○", unscheduled: "", paused: "‖", future: "·" };

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}
function action(text: string, label: string, run: () => void) {
  const button = node("button", text, "account-btn");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.onclick = run;
  return button;
}
const formatDate = new Intl.DateTimeFormat("ru", { timeZone: "UTC", day: "numeric", month: "long", weekday: "short" });
const shortDate = new Intl.DateTimeFormat("ru", { timeZone: "UTC", day: "numeric", month: "long" });
const monthName = new Intl.DateTimeFormat("ru", { timeZone: "UTC", month: "long" });
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
function dateRange(from: string, to: string) {
  const end = shortDate.format(new Date(to));
  return from.slice(0, 7) === to.slice(0, 7)
    ? Number(from.slice(8)) + "–" + end
    : shortDate.format(new Date(from)) + " – " + end;
}
const types = { check: "Отметка", count: "Количество", duration: "Продолжительность", limit: "Отказ или ограничение" };
const cadences = { daily: "Каждый день", weekdays: "Будни", weekends: "Выходные", selected: "Выбранные дни", weekly: "Раз в неделю", interval: "Интервал в днях" };

export function mountHabits(main: HTMLElement, repo: OrganizerRepository, bridge: TaskBridge,
  reorder: (list: HTMLElement, render: () => void, persist: (items: OrganizerEntity[]) => void) => void,
  openFocus?: (target: { kind: "habit"; id: string; title: string; minutes?: number }) => void) {
  let lastToday = localDay();
  let date = lastToday, mode = "day", period = 30, detail = "", scope = repo.scopeUid();
  let monthlyTrend = false, otherOpen = false, allHistory = false;
  const view = node("section", "", "view organizer-view");
  view.id = "habitsView";
  const head = node("div", "", "view-head");
  const add = action("+", "Создать привычку", () => edit());
  add.classList.add("icon-create", "primary-account");
  const menu = node("details", "", "task-more");
  const menuToggle = node("summary", "⋯");
  menuToggle.setAttribute("aria-label", "Действия с привычками");
  menu.append(menuToggle, action("Начать заново", "Начать заново · привычки", () => { menu.open = false; chooseRestart(); }));
  head.append(node("h1", "Привычки"), menu, add);
  const tabs = node("div", "", "habit-controls habit-segments");
  const dateControls = node("div", "", "habit-controls habit-date");
  const body = node("div");
  const restartAll = action("Начать всё заново", "Начать всё заново", chooseRestartAll);
  restartAll.classList.add("habit-restart-all");
  // Lucide RotateCcw, rendered directly in the organizer DOM.
  restartAll.insertAdjacentHTML("afterbegin", '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>');
  view.append(head, tabs, dateControls, body, restartAll);
  main.append(view);
  const todayCard = node("section", "", "habit-today today-habits-card");
  todayCard.setAttribute("aria-label", "Привычки на сегодня");
  const today = node("details");
  const openHabits = action("Открыть привычки", "Открыть привычки", () => bridge.switchView("habits"));
  openHabits.classList.add("account-btn", "today-habits-link");
  const noHabitsToday = node("p", "На сегодня нет привычек", "today-no-habits");
  todayCard.append(today, noHabitsToday, openHabits);
  document.querySelector("#todaySide")?.append(todayCard);
  const todaySummary = node("summary");
  const todayCount = node("span", "", "habit-today-count");
  todaySummary.append(node("span", "Привычки"), todayCount);
  const todayList = node("div", "", "habit-list");
  today.append(todaySummary, todayList);
  const editor = node("dialog", "", "habit-dialog category-management-dialog");
  const results = node("dialog", "", "habit-dialog category-management-dialog");
  const restart = node("dialog", "", "habit-dialog category-management-dialog habit-restart-dialog");
  const resetAllDialog = node("dialog", "", "habit-dialog category-management-dialog habit-restart-dialog");
  resetAllDialog.id = "habitRestartAllDialog";
  resetAllDialog.setAttribute("aria-labelledby", "habitRestartAllTitle");
  document.body.append(editor, results, restart, resetAllDialog);
  let resettingAll = false;

  function chooseRestartAll() {
    if (resettingAll || resetAllDialog.open) return;
    const initialScope = repo.scopeUid();
    const form = node("form");
    const heading = node("h2", "Начать всё заново?");
    heading.id = "habitRestartAllTitle";
    const error = node("p"); error.setAttribute("role", "alert");
    const footer = node("div", "", "habit-controls");
    const cancel = action("Отмена", "Отмена", () => resetAllDialog.close());
    cancel.autofocus = true;
    const submit = node("button", "Начать заново", "account-btn danger-action");
    submit.type = "submit";
    footer.append(cancel, submit);
    form.append(heading,
      node("p", "Вся история выполнения и статистика привычек будут сброшены. Сами привычки, цели, расписание и напоминания сохранятся."),
      node("p", "Отслеживание начнётся с сегодняшнего дня."), error, footer);
    resetAllDialog.oncancel = event => { if (resettingAll) event.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (resettingAll || initialScope !== repo.scopeUid()) return;
      const ids = readHabits(repo).map(habit => habit.id);
      if (!ids.length) { resetAllDialog.close(); return; }
      resettingAll = true; submit.disabled = cancel.disabled = true; error.textContent = "";
      try {
        const newDay = localDay();
        await restartHabits(repo, ids, newDay, true);
        await repo.flushLocalStorage();
        if (initialScope !== repo.scopeUid()) return;
        resetAllDialog.close();
        date = newDay; allHistory = false;
        render();
        bridge.show("Отслеживание всех привычек начато заново");
      } catch {
        error.textContent = "Не удалось подтвердить сброс. Проверьте локальное хранилище и повторите попытку.";
      } finally {
        resettingAll = false; submit.disabled = cancel.disabled = false;
      }
    };
    resetAllDialog.replaceChildren(form);
    resetAllDialog.showModal();
  }

  function chooseRestart(single?: Habit) {
    const initialScope = repo.scopeUid();
    const form = node("form");
    const day = localDay();
    const inactive = node("input"); inactive.type = "checkbox";
    const archived = node("input"); archived.type = "checkbox";
    const target = () => single ? readHabits(repo).filter(habit => habit.id === single.id) : readHabits(repo).filter(habit =>
      habit.archived ? archived.checked : inactive.checked || !!rulesOn(habit.revisions, day)?.active);
    const safe = node("input"); safe.type = "radio"; safe.name = "restart"; safe.checked = true;
    const clear = node("input"); clear.type = "radio"; clear.name = safe.name;
    const summary = node("p", "", "habit-secondary");
    const warning = node("p", "История выполнения будет удалена из активных данных. Название, цель, расписание и напоминания сохранятся.", "habit-secondary");
    const error = node("p"); error.setAttribute("role", "alert");
    const footer = node("div", "", "habit-controls");
    const cancel = action("Отмена", "Отмена", () => restart.close());
    const submit = action("Начать заново", "Начать заново", () => {}); submit.type = "submit";
    const update = () => {
      const habits = target();
      summary.textContent = `Привычек: ${habits.length}. ${clear.checked ? "История будет удалена." : "История сохранится."}` +
        (!clear.checked && habits.some(habit => habit.marks.has(day)) ? " Сегодняшние отметки останутся в прошлом периоде." : "");
      warning.hidden = !clear.checked;
      submit.disabled = !habits.length;
    };
    form.onchange = update;
    form.append(node("h2", single ? "Начать заново · " + single.title : "Начать заново"),
      node("p", "Цели, расписания и напоминания сохранятся.", "habit-secondary"));
    if (!single) form.append(field("Включить приостановленные", inactive), field("Включить архивные", archived));
    form.append(field("Начать новый период", safe), field("Полностью сбросить историю", clear), summary, warning, error, footer);
    footer.append(cancel, submit);
    let busy = false;
    restart.oncancel = event => { if (busy) event.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || initialScope !== repo.scopeUid()) return;
      const habits = target();
      if (!habits.length || (clear.checked && !window.confirm(`Сбросить историю выбранных привычек (${habits.length})? Перед сбросом будет проверена защитная копия.`))) return;
      busy = true; submit.disabled = cancel.disabled = true;
      try {
        await restartHabits(repo, habits.map(habit => habit.id), localDay(), clear.checked);
        restart.close(); allHistory = false; render(); bridge.show("Начат новый период");
      } catch {
        error.textContent = "Не удалось безопасно начать новый период. Проверьте доступное место и повторите попытку.";
      } finally { busy = false; cancel.disabled = false; update(); }
    };
    restart.replaceChildren(form); update(); restart.showModal();
  }

  const write = (habit: Habit, day: string, mark: HabitMark | null) => {
    try {
      const policy = habit.marks.get(day)?.policy ?? rulesOn(habit.revisions, day);
      saveHabitMark(repo, habit.id, day, mark && { ...mark, policy }, habit.periods.at(-1)?.id); render();
    }
    catch { bridge.show("Не удалось сохранить отметку"); }
  };
  function resultDialog(habit: Habit, day: string, policy: HabitPolicy) {
    const manualId = habitMarkId(habit.id, day, habit.periods.at(-1)?.id);
    const previous = repo.entities().find(item => item.id === manualId && !item.deletedAt)?.habitMark as HabitMark | undefined;
    const form = node("form");
    const amount = node("input");
    amount.type = "number"; amount.min = "0"; amount.max = "1000000"; amount.step = "any";
    amount.value = previous?.amount?.toString() ?? "";
    const comment = node("input");
    comment.maxLength = 240; comment.value = previous?.comment ?? "";
    const state = node("select");
    for (const [value, label] of [["recorded", policy.target === null ? "Выполнено" : "Записать результат"], ["failed", "Не выполнено"], ["skipped", "Осознанный пропуск"]]) {
      state.add(new Option(label, value));
    }
    state.value = previous?.result ?? "recorded";
    const amountLabel = field(policy.type === "duration" ? "Минуты вручную" : policy.unit || "Значение", amount);
    const update = () => { amountLabel.hidden = policy.target === null || state.value !== "recorded"; amount.required = !amountLabel.hidden; };
    state.onchange = update; update();
    const bar = node("div", "", "habit-controls");
    const save = action("✓", "Сохранить отметку", () => form.requestSubmit());
    save.classList.add("primary-account");
    bar.append(action("×", "Закрыть", () => results.close()), save);
    if (previous) bar.append(action("Сбросить", "Удалить отметку", () => { write(habit, day, null); results.close(); }));
    form.append(node("h2", habit.title), bar, field("Результат", state), amountLabel, field("Комментарий", comment));
    form.onsubmit = event => {
      event.preventDefault();
      write(habit, day, { result: state.value as HabitMark["result"], amount: amountLabel.hidden ? null : amount.valueAsNumber, comment: comment.value.trim() });
      results.close();
    };
    results.replaceChildren(form); results.showModal();
  }
  function toggleMark(habit: Habit, day: string, policy: HabitPolicy, status: HabitStatus) {
    if (policy.target !== null && policy.type !== "check") { resultDialog(habit, day, policy); return; }
    write(habit, day, status === "done" ? null : { result: "recorded", amount: null, comment: habit.marks.get(day)?.comment ?? "" });
  }
  function field(label: string, input: HTMLElement) {
    const field = node("label"); field.append(node("span", label), input); return field;
  }
  function edit(habit?: Habit) {
    const now = localDay();
    const policy = habit?.revisions.at(-1)?.policy;
    const form = node("form");
    const name = node("input"); name.maxLength = 180; name.required = true; name.value = habit?.title ?? "";
    const select = (options: Record<string, string>, value: string) => {
      const control = node("select");
      for (const [id, label] of Object.entries(options)) control.add(new Option(label, id));
      control.value = value; return control;
    };
    const input = (type: string, value: string) => { const control = node("input"); control.type = type; control.value = value; return control; };
    const type = select(types, policy?.type ?? "check");
    const cadence = select(cadences, policy?.cadence ?? "daily");
    const goal = input("number", policy?.target?.toString() ?? ""); goal.min = "0"; goal.max = "1000000"; goal.step = "any";
    const unit = input("text", policy?.unit ?? ""); unit.maxLength = 32;
    const start = input("date", policy?.startsOn ?? now); start.required = true; start.min = "1900-01-01"; start.max = "9998-12-31";
    const frequency = input("number", String(policy?.frequency ?? 1)); frequency.min = "1"; frequency.step = "1";
    const reminder = input("time", policy?.reminder ?? "");
    const weekDays = node("fieldset", "", "habit-days");
    weekDays.append(node("legend", "Дни недели"));
    const days = ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map((label, index) => {
      const day = input("checkbox", String(index + 1)); day.checked = policy?.weekdays.includes(index + 1) ?? false; weekDays.append(field(label, day)); return day;
    });
    const purpose = input("text", habit?.purpose ?? ""); purpose.maxLength = 400;
    const cue = input("text", habit?.cue ?? ""); cue.maxLength = 160;
    const description = node("textarea"); description.maxLength = 1000; description.value = habit?.description ?? "";
    const extra = node("details", "", "habit-extra");
    extra.append(node("summary", "Дополнительно"), field("Зачем мне эта привычка", purpose), field("После какого действия", cue), field("Описание", description));
    const goalField = field("Цель или верхний предел", goal);
    const unitField = field("Единица измерения", unit);
    const frequencyField = field("Количество", frequency);
    const update = () => {
      goalField.hidden = type.value === "check"; goal.required = type.value === "count" || type.value === "duration";
      goal.min = goal.required ? "0.01" : "0";
      unitField.hidden = type.value === "check" || type.value === "duration";
      frequencyField.hidden = cadence.value !== "interval" && cadence.value !== "weekly";
      frequency.required = !frequencyField.hidden; frequency.max = cadence.value === "weekly" ? "7" : "365";
      weekDays.hidden = cadence.value !== "selected";
    };
    type.onchange = cadence.onchange = update; update();
    const reminderStatus = node("span", "", "habit-reminder-status");
    const clearReminder = action("Выключить", "Выключить напоминание", () => { reminder.value = ""; updateReminder(); });
    const updateReminder = () => { reminderStatus.textContent = reminder.value ? "" : "Не задано"; clearReminder.hidden = !reminder.value; };
    reminder.oninput = updateReminder; updateReminder();
    const reminderControls = node("div", "", "habit-reminder");
    const alertEditor = createAlertPolicyEditor(policy?.alertPolicy);
    const readReminderAlertPolicy = () => {
      const alertPolicy = alertEditor.read();
      return alertPolicy ? { alertPolicy } : {};
    };
    reminderControls.append(field("Время напоминания", reminder), reminderStatus, clearReminder, alertEditor.element);
    const snapshot = () => JSON.stringify(Array.from(form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"), input =>
      input instanceof HTMLInputElement && input.type === "checkbox" ? input.checked : input.value));
    let initial = "";
    const cancelEdit = () => {
      if (snapshot() === initial || confirm("Закрыть без сохранения изменений?")) editor.close();
    };
    editor.oncancel = event => { event.preventDefault(); cancelEdit(); };
    const toolbar = node("header", "", "habit-controls habit-editor-head");
    const save = action("✓", "Сохранить привычку", () => form.requestSubmit()); save.classList.add("primary-account");
    toolbar.append(action("×", "Закрыть", cancelEdit), node("h2", habit ? "Привычка" : "Новая привычка"));
    if (habit) {
      const trash = action("", "Удалить привычку", () => erase(habit));
      trash.classList.add("danger-action");
      trash.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
      toolbar.append(trash);
    }
    toolbar.append(save);
    form.append(toolbar, field("Название", name), field("Тип отслеживания", type), goalField, unitField,
      field("Расписание", cadence), weekDays, frequencyField, field("Дата начала", start), reminderControls, extra);
    initial = snapshot();
    form.onsubmit = event => {
      event.preventDefault();
      const next = habitPolicySchema.safeParse({ startsOn: start.value, type: type.value, cadence: cadence.value,
        target: goalField.hidden || !goal.value ? null : goal.valueAsNumber,
        unit: type.value === "duration" ? "мин" : unitField.hidden ? "" : unit.value.trim(),
        frequency: frequencyField.hidden ? 1 : frequency.valueAsNumber, weekdays: days.filter(day => day.checked).map(day => Number(day.value)),
        reminder: reminder.value || null, ...readReminderAlertPolicy(), active: policy?.active ?? true });
      if (!next.success || !name.value.trim()) { bridge.show("Проверьте название, цель и расписание"); return; }
      const existing = readHabits(repo);
      try {
        saveHabit(repo, { id: habit?.id ?? crypto.randomUUID(), title: name.value.trim(), archived: habit?.archived ?? false,
          order: habit?.order ?? (existing.at(-1)?.order ?? -1) + 1, purpose: purpose.value.trim(), cue: cue.value.trim(), description: description.value.trim() },
          !policy || JSON.stringify(policy) !== JSON.stringify(next.data)
            ? { effectiveOn: habit || now < start.value ? now : start.value, policy: next.data } : undefined);
        editor.close(); render();
      } catch { bridge.show("Не удалось сохранить привычку"); }
    };
    editor.replaceChildren(form); editor.showModal();
  }
  async function erase(habit: Habit) {
    const scope = repo.scopeUid();
    if (!await confirmRemoval("привычку", habit.title, "История отметок будет удалена.") || scope !== repo.scopeUid()) return;
    try { removeHabit(repo, habit.id); editor.close(); render(); }
    catch { bridge.show("Не удалось удалить привычку"); }
  }
  function activate(habit: Habit, archive: boolean, active: boolean) {
    const now = localDay(), activePolicy = rulesOn(habit.revisions, now) ?? habit.revisions.at(-1)?.policy;
    if (!activePolicy) return;
    try {
      saveHabit(repo, { ...habit, archived: archive }, { effectiveOn: now, policy: { ...activePolicy, active } });
      render();
    } catch { bridge.show("Не удалось изменить привычку"); }
  }
  function row(habit: Habit, day: string, draggable: boolean) {
    const item = node("div", "", "habit-row");
    const policy = rulesOn(habit.revisions, day);
    const mark = habit.marks.get(day);
    const status = day < (habit.periods.at(-1)?.day ?? "") ? "unscheduled" : statusOn(policy, day, localDay(), mark);
    const eligible = day >= (habit.periods.at(-1)?.day ?? "") && !!policy && scheduledOn(policy, day) && !["unscheduled","future","paused"].includes(status);
    item.dataset.status = status;
    const check = action(symbols[status] || "·", statusLabels[status] + " · " + habit.title, () => policy && toggleMark(habit, day, policy, status));
    check.disabled = !eligible;
    check.classList.add("habit-mark");
    if (policy?.target !== null && policy?.target !== undefined && policy.type !== "check") {
      check.textContent = `${mark?.amount ?? "–"}/${policy.target}`;
    } else {
      check.classList.add("habit-check");
      check.replaceChildren(node("span", status === "unmarked" ? "" : symbols[status], "habit-check-face"));
    }
    const title = node("div", habit.title, "habit-title");
    if (policy?.cadence === "weekly") {
      const week = startOfWeek(day);
      const stat = summarizeHabit(habit.revisions, habit.marks, week, shiftDay(week, 6), localDay());
      title.append(node("small", `${stat.successes}/${policy.frequency} дней за неделю`));
    }
    const menu = node("details", "", "note-menu");
    const more = node("summary", "⋯"); more.setAttribute("aria-label", "Действия привычки " + habit.title);
    const options = node("div");
    const option = (label: string, callback: () => void) => action(label, label, () => { menu.open = false; callback(); });
    if (eligible && policy) {
      options.append(option("Изменить отметку", () => resultDialog(habit, day, policy)));
      if (policy.type === "duration" && policy.target !== null) {
        const step = 5;
        options.append(option("+" + step, () => write(habit, day, { result: "recorded", amount: Math.min(1_000_000, (Number((repo.entities().find(item => item.id === habitMarkId(habit.id, day, habit.periods.at(-1)?.id) && !item.deletedAt)?.habitMark as HabitMark | undefined)?.amount) || 0) + step), comment: mark?.comment ?? "" })));
      }
    }
    const current = rulesOn(habit.revisions, localDay()) ?? habit.revisions.at(-1)?.policy;
    if (openFocus && !habit.archived) options.append(option("Запустить таймер", () => {
      const today = localDay(), current = rulesOn(habit.revisions, today);
      const minutes = current?.type === "duration" && current.target
        ? Math.max(0, current.target - (habit.marks.get(today)?.amount ?? 0)) : undefined;
      openFocus({ kind: "habit", id: habit.id, title: habit.title, minutes });
    }));
    options.append(option("Начать заново", () => chooseRestart(habit)));
    options.append(option("Редактировать", () => edit(habit)), option("Статистика", () => { detail = habit.id; mode = "stats"; bridge.switchView("habits"); render(); }));
    if (!habit.archived) options.append(option(current?.active ? "Пауза" : "Возобновить", () => activate(habit, false, !current?.active)));
    options.append(option(habit.archived ? "Вернуть из архива" : "Архивировать", () => activate(habit, !habit.archived, habit.archived)), option("Удалить", () => erase(habit)));
    menu.append(more, options);
    item.append(check, title);
    if (eligible && policy?.type === "count") {
      item.append(action("+1", "Прибавить 1 · " + habit.title, () => write(habit, day, {
        result: "recorded", amount: Math.min(1_000_000, (mark?.amount ?? 0) + 1), comment: mark?.comment ?? "",
      })));
    }
    item.append(menu);
    if (draggable) {
      item.tabIndex = 0;
      item.dataset.orderRow = ""; item.dataset.orderGroup = "habits"; item.dataset.entityId = "habit:" + habit.id;

    }
    return item;
  }
  function progress(habits: Habit[], day: string) {
    let total = 0, done = 0;
    for (const habit of habits) {
      const policy = rulesOn(habit.revisions, day);
      if (!policy || policy.cadence === "weekly" || day < (habit.periods.at(-1)?.day ?? "")) continue;
      const status = statusOn(policy, day, localDay(), habit.marks.get(day));
      if (!["future", "unscheduled", "paused"].includes(status)) total++;
      if (status === "done") done++;
    }
    return { total, done };
  }
  function week(habits: Habit[]) {
    const start = startOfWeek(date);
    const days = Array.from({ length: 7 }, (_, index) => shiftDay(start, index));
    const table = node("table", "", "habit-week-table");
    const columns = node("colgroup");
    columns.append(node("col", "", "habit-name-column"), ...days.map(() => node("col")));
    table.append(columns);
    const header = table.createTHead().insertRow();
    header.append(node("th", "Привычка"), ...days.map((day, index) => {
      const cell = node("th");
      cell.scope = "col";
      cell.classList.toggle("habit-current-day", day === localDay());
      cell.append(node("span", weekdays[index]), node("span", String(Number(day.slice(8)))));
      return cell;
    }));
    const content = table.createTBody();
    for (const habit of habits) {
      const row = content.insertRow();
      const label = node("th"); label.scope = "row";
      const full = node("details", "", "habit-week-name");
      full.append(node("summary", habit.title));
      label.append(full); row.append(label);
      for (const day of days) {
        const policy = rulesOn(habit.revisions, day);
        const status = day < (habit.periods.at(-1)?.day ?? "") ? "unscheduled" : statusOn(policy, day, localDay(), habit.marks.get(day));
        const button = action(symbols[status], `${habit.title} · ${day} · ${statusLabels[status]}`, () => policy && toggleMark(habit, day, policy, status));
        button.dataset.status = status;
        button.disabled = day < (habit.periods.at(-1)?.day ?? "") || !policy || !scheduledOn(policy, day) || ["unscheduled","future","paused"].includes(status);
        const cell = row.insertCell();
        cell.classList.toggle("habit-current-day", day === localDay());
        cell.append(button);
      }
    }
    const scroll = node("div", "", "habit-week-scroll"); scroll.append(table);
    const legend = node("details", "", "habit-extra habit-secondary");
    legend.append(node("summary", "Обозначения"), node("p", "✓ Выполнено · ○ Нет отметки · ◐ Частично · × Не выполнено · – Пропуск · ‖ Пауза · · Будущий день · пусто: не запланировано"));
    body.append(scroll, legend);
  }
  function trend(habit: Habit, now: string, monthly: boolean) {
    const panel = node("div", "", "habit-trend");
    panel.append(node("h3", monthly ? "По месяцам" : "По неделям"));
    const startOfMonth = (offset: number) => {
      const date = new Date(now + "T00:00:00Z");
      date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() + offset);
      return date.toISOString().slice(0, 10);
    };
    for (let index = -5; index <= 0; index++) {
      const from = monthly ? startOfMonth(index) : shiftDay(startOfWeek(now), index * 7);
      const to = monthly ? shiftDay(startOfMonth(index + 1), -1) : shiftDay(from, 6);
      const first = habit.revisions[0];
      const activeStart = habit.periods.at(-1)?.day ?? first.effectiveOn;
      if (to < activeStart || to < first.policy.startsOn) continue;
      const { done, planned } = summarizeHabit(habit.revisions, habit.marks, from < activeStart ? activeStart : from, to, now);
      const bar = node("div", "", "habit-trend-row");
      bar.append(node("span", monthly ? monthName.format(new Date(from)) : dateRange(from, to)));
      const meter = node("progress"); meter.max = planned || 1; meter.value = done;
      meter.setAttribute("aria-label", from + " · " + (planned ? done + " из " + planned : "Нет целей"));
      bar.append(meter, node("span", planned ? done + "/" + planned : "–")); panel.append(bar);
    }
    return panel;
  }
  function stats(habits: Habit[]) {
    const now = localDay();
    const options = node("div", "", "habit-controls");
    options.hidden = allHistory;
    const ranges = [[7,"7 дней"],[30,"30 дней"],[90,"90 дней"],[0,"Весь период"]] as const;
    for (const [days, label] of ranges) {
      const button = action(label, label, () => { period = days; render(); });
      button.setAttribute("aria-pressed", String(period === days)); options.append(button);
    }
    body.append(options);
    const scopes = node("div", "", "habit-controls habit-segments");
    for (const [all, label] of [[false, "Текущий период"], [true, "Вся история"]] as const) {
      const button = action(label, label, () => { allHistory = all; render(); });
      button.setAttribute("aria-pressed", String(allHistory === all)); scopes.append(button);
    }
    body.append(scopes);
    if (detail) body.append(action("‹ Все привычки", "Все привычки", () => { detail = ""; render(); }));
    const totals = habits.filter(habit => !detail || habit.id === detail).map(habit => {
      const start = [period ? shiftDay(now, 1 - period) : habit.revisions[0].effectiveOn, habit.periods.at(-1)?.day ?? ""].sort().at(-1)!;
      return { habit, start, stat: summarizeHabit(habit.revisions, habit.marks, start, now, now) };
    });
    const planned = totals.reduce((sum, item) => sum + item.stat.planned, 0);
    const done = totals.reduce((sum, item) => sum + item.stat.done, 0);
    if (!allHistory && !totals.some(({ stat }) => stat.marked)) {
      body.append(node("p", totals.some(({ habit }) => habit.marks.size) ? "За выбранный период отметок нет" : "Статистика появится после первых отметок", "habit-secondary"));
    } else if (!allHistory) body.append(node("p", planned ? `Выполнено ${done} из ${planned} · ${Math.round(100 * done / planned)}%` : "Пока нет запланированных целей", "habit-progress"));
    for (const { habit, stat, start } of totals) {
      const card = node("section", "", "habit-stat");
      card.append(action(habit.title, "Статистика " + habit.title, () => { detail = habit.id; render(); }));
      if (!allHistory) card.append(node("p", stat.marked ? `Выполнено ${stat.successes} · Текущая серия ${stat.current} · Лучшая ${stat.longest}` : "Нет данных"));
      if (!allHistory && stat.marked) {
        const extra = node("details", "", "habit-extra habit-secondary");
        extra.append(node("summary", "Подробности"), node("p", `С отметками ${stat.marked} · Без отметок ${stat.unmarked} · Пропуски ${stat.skipped}`));
        card.append(extra);
      }
      if (!allHistory && detail && stat.marked) {
        const switches = node("div", "", "habit-controls habit-segments");
        for (const [monthly, label] of [[false, "По неделям"], [true, "По месяцам"]] as const) {
          const button = action(label, label, () => { monthlyTrend = monthly; render(); });
          button.setAttribute("aria-pressed", String(monthlyTrend === monthly)); switches.append(button);
        }
        card.append(switches, trend(habit, now, monthlyTrend));
        const history = node("ul");
        for (const [day, mark] of [...habit.marks.entries()].sort(([a], [b]) => b.localeCompare(a))) {
          if (day > now || day < start) continue;
          const status = statusOn(rulesOn(habit.revisions, day), day, now, mark);
          history.append(node("li", `${formatDate.format(new Date(day))} · ${statusLabels[status]}${mark.amount === null ? "" : " · " + mark.amount}${mark.comment ? " · " + mark.comment : ""}`));
        }
        const calendar = node("div", "", "habit-history-grid");
        const dateDetails = node("p", "", "habit-secondary");
        dateDetails.setAttribute("aria-live", "polite");
        const visibleStart = [start, shiftDay(now, -90), habit.revisions[0].effectiveOn].sort().at(-1)!;
        for (let day = startOfWeek(visibleStart); day <= now; day = shiftDay(day, 1)) {
          if (day < visibleStart) { calendar.append(node("span")); continue; }
          const mark = habit.marks.get(day);
          const status = statusOn(rulesOn(habit.revisions, day), day, now, mark);
          const label = formatDate.format(new Date(day));
          const cell = action(symbols[status], label + " · " + statusLabels[status], () => {
            dateDetails.textContent = [label, statusLabels[status], mark?.amount, mark?.comment].filter(value => value != null && value !== "").join(" · ");
          });
          cell.dataset.status = status;
          calendar.append(cell);
        }
        const allMarks = node("details", "", "habit-extra"); allMarks.append(node("summary", "Список отметок"), history);
        card.append(node("h3", "История"), calendar, dateDetails, allMarks);
      }
      if (allHistory) {
        for (const [id, marks] of [...habit.history].reverse()) {
          const previous = habit.periods.find(period => period.id === id);
          const range = node("details", "", "habit-extra");
          range.open = !!detail;
          const start = previous?.day ?? habit.revisions[0].effectiveOn;
          const index = previous ? habit.periods.indexOf(previous) + 2 : 1;
          range.append(node("summary", `Период ${index} · с ${shortDate.format(new Date(start))} · Отметки: ${marks.size}`));
          const entries = node("ul");
          for (const [day, mark] of [...marks].sort(([a], [b]) => b.localeCompare(a))) {
            const status = statusOn(rulesOn(habit.revisions, day), day, now, mark);
            entries.append(node("li", [formatDate.format(new Date(day)), statusLabels[status], mark.amount, mark.comment]
              .filter(value => value != null && value !== "").join(" · ")));
          }
          range.append(marks.size ? entries : node("p", "Нет данных")); card.append(range);
        }
      }
      body.append(card);
    }
  }
  const prefId = "preference:habitsToday";
  const showToday = () => repo.entities().find(item => item.id === prefId)?.value !== false;
  const settings = document.querySelector("#settingsView");
  const preference = node("input"); preference.type = "checkbox";
  preference.onchange = () => {
    repo.patch(prefId, "assignment", { organizerFeature: "navigationPreference", preferenceId: "habitsToday", value: preference.checked }); render();
  };
  const preferenceLabel = field("Привычки в разделе «Сегодня»", preference);
  preferenceLabel.className = "habit-today-preference"; settings?.append(preferenceLabel);
  function render() {
    if (scope !== repo.scopeUid()) {
      scope = repo.scopeUid(); detail = ""; mode = "day"; date = localDay();
      if (editor.open) editor.close();
      if (results.open) results.close();
      if (restart.open) restart.close();
      if (resetAllDialog.open) resetAllDialog.close();
      today.open = false;
    }
    const habits = readHabits(repo);
    restartAll.hidden = !habits.length;
    const now = localDay();
    const scheduled = (day: string) => habits.filter(habit => {
      const policy = rulesOn(habit.revisions, day);
      return policy && scheduledOn(policy, day);
    });
    const todayHabits = scheduled(now);
    const todayProgress = progress(todayHabits, now);
    preference.checked = showToday();
    todayCard.hidden = !preference.checked;
    today.hidden = !todayHabits.length;
    noHabitsToday.hidden = todayHabits.length > 0;
    todayCount.textContent = todayProgress.total ? todayProgress.done + "/" + todayProgress.total : "Цели недели";
    if (today.open) todayList.replaceChildren(...todayHabits.map(habit => row(habit, now, false)));
    tabs.replaceChildren(...Object.entries({ day: "День", week: "Неделя", stats: "Статистика" }).map(([id, label]) => {
      const button = action(label, label, () => { mode = id; if (id !== "stats") detail = ""; render(); });
      button.setAttribute("aria-pressed", String(id === mode)); return button;
    }));
    const stride = mode === "week" ? 7 : 1;
    function move(amount: number) { date = shiftDay(date, amount * stride); render(); }
    dateControls.hidden = mode === "stats";
    dateControls.replaceChildren(action("‹", mode === "week" ? "Предыдущая неделя" : "Предыдущий день", () => move(-1)),
      node("time", mode === "week" ? dateRange(startOfWeek(date), shiftDay(startOfWeek(date), 6)) : (date === now ? "Сегодня, " : "") + shortDate.format(new Date(date))),
      action("›", mode === "week" ? "Следующая неделя" : "Следующий день", () => move(1)));
    if (date !== now && (mode !== "week" || startOfWeek(date) !== startOfWeek(now))) {
      dateControls.append(action("Сегодня", "Вернуться к сегодняшнему дню", () => { date = localDay(); render(); }));
    }
    body.replaceChildren();
    if (mode === "week") { week(habits.filter(habit => habit.revisions[0].effectiveOn <= shiftDay(startOfWeek(date), 6))); return; }
    if (mode === "stats") { stats(habits); return; }
    const progressToday = progress(scheduled(date), date);
    if (progressToday.total) {
      const { done, total } = progressToday;
      const dayProgress = node("div", "", "habit-day-progress");
      const planned = scheduled(date).filter(habit => habit.revisions.length && rulesOn(habit.revisions, date)?.cadence !== "weekly");
      const fresh = planned.length > 0 && planned.every(habit => habit.periods.at(-1)?.clear && !habit.marks.has(date));
      const label = node("p", fresh ? "Нет отметок" : `Выполнено ${done} из ${total} · ${Math.round(100 * done / total)}%`, "habit-progress");
      const meter = node("progress"); meter.max = total; meter.value = done;
      meter.setAttribute("aria-label", "Дневной прогресс привычек");
      dayProgress.append(label, meter); body.append(dayProgress);
    }
    const list = node("div", "", "habit-list");
    const shown = scheduled(date);
    for (const habit of shown) list.append(row(habit, date, date === now));
    body.append(list);
    if (!shown.length) body.append(node("p", "На этот день привычек нет", "habit-secondary"));
    if (date === now) {
      const persistOrder = (items: OrganizerEntity[]) => {
        const byId = new Map(habits.map(habit => ["habit:" + habit.id, habit]));
        const moved = items.map(item => byId.get(item.id)).filter((habit): habit is Habit => !!habit);
        const selected = new Set(moved.map(habit => habit.id));
        let index = 0;
        const updated = habits.map(habit => selected.has(habit.id) ? moved[index++] : habit);
        repo.patchMany(updated.flatMap((habit, order) => habit.order === order ? [] :
          [{ id: "habit:" + habit.id, kind: "assignment", values: { manualOrder: order } }]));
      };
      if (shown.length >= 2) reorder(list, render, persistOrder);
      const other = habits.filter(habit => !shown.includes(habit));
      if (other.length) {
        const more = node("details", "", "habit-today"), otherList = node("div", "", "habit-list");
        more.open = otherOpen;
        more.ontoggle = () => { otherOpen = more.open; };
        otherList.append(...other.map(habit => row(habit, now, true)));
        more.append(node("summary", "Другие привычки и архив"), otherList);
        body.append(more);
        if (other.length >= 2) reorder(otherList, render, persistOrder);
      }
    }
  }
  today.ontoggle = () => { if (today.open) render(); };
  const checkDate = () => {
    const now = localDay();
    if (now === lastToday || document.hidden) return;
    if (date === lastToday) date = now;
    lastToday = now;
    render();
  };
  window.setInterval(checkDate, 30_000);
  document.addEventListener("visibilitychange", checkDate);
  return render;
}
