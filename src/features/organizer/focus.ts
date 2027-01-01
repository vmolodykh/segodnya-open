import { confirmRemoval } from "./confirmRemoval";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { readHabits } from "./habitsRepository";
import { localDay, rulesOn, scheduledOn } from "./habitSchedule";
import type { OrganizerRepository } from "./repository";

type Mode = "timer" | "pomodoro" | "stopwatch";
type Target = { kind: "task" | "habit"; id: string; title: string; minutes?: number };
type Session = {
  id: string; mode: Mode; started: number; runningSince: number | null;
  elapsed: number; limit: number | null; phase: number; target: Target | null; habitPeriod?: string; habitDay?: string;
};
const labels = { timer: "Таймер", pomodoro: "Помидор", stopwatch: "Секундомер" };
const defaults = { minutes: 25, seconds: 0, signal: false, vibrate: false, notify: false, work: 25, short: 5, long: 15, rounds: 4, autoBreak: false, autoWork: false };

export function mountFocus(main: Element, repo: OrganizerRepository, open: () => void, tasks: () => readonly { id: string | number; title: string }[]) {
  const view = document.createElement("section");
  view.id = "focusView";
  view.className = "view organizer-view";
  view.innerHTML = '<div class="view-head"><h1>Фокус</h1></div><div class="focus-modes"></div><p class="focus-target"></p><details class="focus-link"><summary>Связать сеанс</summary><label>Поиск дела или привычки <input type="search"></label><div></div></details><p class="focus-phase"></p><div class="focus-clock"><output>25:00</output></div><div class="focus-presets"></div><div class="focus-controls"></div><details><summary>Настройки</summary><div class="focus-settings"></div></details><details><summary>История сеансов</summary><ol></ol></details>';
  main.append(view);
  const panel = document.createElement("aside");
  panel.className = "focus-active";
  panel.setAttribute("aria-label", "Активный сеанс");
  const panelTitle = button(panel, "", open);
  const panelPause = button(panel, "Пауза", togglePause);
  button(panel, "Остановить", stop);
  main.before(panel);
  const find = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const modes = find(".focus-modes"), controls = find(".focus-controls"), presets = find(".focus-presets");
  const fields = find(".focus-settings"), clock = find(".focus-clock"), history = find("ol");
  let scope = repo.scopeUid(), mode: Mode = "timer", target: Target | null = null, phase = 0;
  let settings = { ...defaults }, session: Session | null = null;
  let finished = false;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const key = () => "segodnya-focus-v1:" + (scope ?? "guest");
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(key()) || "{}");
      settings = { ...defaults, ...saved.settings };
      session = saved.session ?? null;
      mode = session?.mode ?? saved.mode ?? "timer";
      target = session?.target ?? null;
      phase = session?.phase ?? saved.phase ?? 0;
    } catch { settings = { ...defaults }; session = null; mode = "timer"; target = null; phase = 0; }
    finished = false;
  }
  function persist() { localStorage.setItem(key(), JSON.stringify({ settings, session, mode, phase })); }
  const elapsed = (run: Session, now: number) => run.elapsed + (run.runningSince === null ? 0 : Math.max(0, now - run.runningSince));
  const working = () => mode !== "pomodoro" || phase % 2 === 0;
  function limit() {
    if (mode === "stopwatch") return null;
    if (mode === "timer") return settings.minutes * 60000 + settings.seconds * 1000;
    return (working() ? settings.work : phase === settings.rounds * 2 - 1 ? settings.long : settings.short) * 60000;
  }
  function button(parent: HTMLElement, name: string, click: () => void) {
    const element = document.createElement("button");
    element.type = "button"; element.className = "account-btn"; element.textContent = name; element.onclick = click;
    parent.append(element);
    return element;
  }
  type NativeState = Partial<Session> & { revision: number; owner?: string; endedAt?: number; natural?: boolean; discard?: boolean };
  const native = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("FocusTimer");
  const timer = registerPlugin<{ state(args: { expected?: number; next?: object; action?: string; id?: string; acknowledge?: boolean; owner?: string }): Promise<NativeState> }>("FocusTimer");
  let audio: AudioContext | undefined;
  let revision = 0, nativeReady = !native, reading = false;
  let nativeUpdates = Promise.resolve();
  const owner = () => scope ?? "guest";
  function adopt(state: NativeState) {
    revision = state.revision || 0;
    if (!session || state.owner !== owner() || state.id !== session.id) return;
    const changed = session.runningSince !== state.runningSince || session.elapsed !== state.elapsed;
    session.runningSince = state.runningSince ?? null;
    session.elapsed = state.elapsed ?? 0;
    if (state.endedAt !== undefined) {
      finish(state.endedAt, !!state.natural, !state.discard);
    } else if (changed) { persist(); render(); }
  }
  function pullNative(initialize = false) {
    if (!native || reading) return;
    reading = true;
    const account = owner();
    nativeUpdates = nativeUpdates.then(async () => {
      const state = await timer.state({});
      if (owner() !== account) return;
      const { completed, ...active } = state as NativeState & { completed?: (Session & { endedAt: number })[] };
      if (state.owner === account && completed?.length) {
        for (const entry of completed) saveSession(entry, entry.endedAt, true);
        await repo.flushLocalStorage();
        if (owner() !== account) return;
        await timer.state({ expected: state.revision, acknowledge: true, owner: account });
        session = active as Session;
        mode = session.mode; phase = session.phase; target = session.target;
        persist(); render();
      }
      const sameScope = !state.owner || state.owner === account;
      if (sameScope && !session && state.id && state.started !== undefined && state.owner === account) {
        session = state as Session; mode = session.mode; phase = session.phase; target = session.target; persist();
      }
      adopt(state);
      if (initialize && session && !state.id) updateAlarm();
      if (initialize && state.id && state.owner !== account) updateAlarm();
    }).catch(console.warn).finally(() => { reading = false; nativeReady = true; });
  }
  function updateAlarm() {
    if (!native) return;
    const account = owner();
    const next = session ? {
      ...session, owner: account, plan: session.mode === "pomodoro" ? settings : undefined,
      transitionBudget: session.mode === "pomodoro" ? Math.max(0, settings.rounds * 2 - 1 - session.phase) : 0, title: session.target?.title || labels[session.mode],
      label: find(".focus-phase").textContent || labels[session.mode],
      notify: settings.notify, signal: settings.signal, vibrate: settings.vibrate,
    } : {};
    nativeUpdates = nativeUpdates.then(async () => {
      if (owner() !== account) return;
      adopt(await timer.state({ expected: revision, next }));
    }).catch(console.warn);
  }
  function nativeAction(action: "toggle" | "stop" | "discard") {
    const id = session?.id, account = owner();
    nativeUpdates = nativeUpdates.then(async () => {
      if (id && owner() === account && session?.id === id) {
        adopt(await timer.state({ expected: revision, action, id }));
      }
    }).catch(console.warn);
  }
  function signal() {
    if (native && settings.notify) return;
    if (settings.signal && audio?.state === "running") {
      const tone = audio.createOscillator(), volume = audio.createGain();
      volume.gain.value = 0.14;
      tone.connect(volume).connect(audio.destination);
      tone.frequency.value = 660; tone.start(); tone.stop(audio.currentTime + 0.35);
    }
    if (settings.vibrate && document.visibilityState === "visible") navigator.vibrate?.(220);
    if (settings.notify && !Capacitor.isNativePlatform() && "Notification" in window && Notification.permission === "granted") {
      void navigator.serviceWorker?.getRegistration().then(registration => {
        if (registration) return registration.showNotification("Фокус", { body: "Время вышло" });
      }).catch(console.warn);
    }
  }
  function start(at = Date.now()) {
    if (!nativeReady || limit() === 0) return;
    const habit = target?.kind === "habit" ? readHabits(repo).find(item => item.id === target?.id) : undefined;
    if (settings.signal && "AudioContext" in window) {
      audio ??= new AudioContext();
      void audio.resume().catch(console.warn);
    }
    finished = false;
    session = { id: crypto.randomUUID(), mode, started: at, runningSince: at, elapsed: 0, limit: limit(), phase, target, habitPeriod: habit?.periods.at(-1)?.id ?? "", habitDay: localDay(new Date(at)) };
    updateAlarm();
    persist();
    render();
  }
  function saveSession(run: Session, at: number, natural: boolean) {
    if (run.mode !== "pomodoro" || run.phase % 2 === 0) {
      const duration = Math.floor(Math.min(elapsed(run, at), run.limit ?? Infinity) / 1000);
      const habit = run.target?.kind === "habit" ? readHabits(repo).find(item => item.id === run.target?.id) : undefined;
      const day = run.habitDay ?? localDay(new Date(run.started));
      const policy = habit && rulesOn(habit.revisions, day);
      const credit = habit && !habit.archived && policy?.type === "duration" && policy.active &&
        rulesOn(habit.revisions, localDay())?.active && scheduledOn(policy, day) &&
        (habit.periods.at(-1)?.id ?? "") === (run.habitPeriod ?? "") && run.started >= (habit.periods.at(-1)?.at ?? 0);
      if (duration > 0 && !repo.entities().some(item => item.id === "focus:" + run.id)) repo.patch("focus:" + run.id, "assignment", {
        organizerFeature: "focusSession", title: run.target?.title || labels[run.mode],
        focusMode: run.mode, focusDay: localDay(new Date(run.started)), focusTimeZone: timeZone, focusStartedAt: run.started, focusEndedAt: at,
        focusSeconds: duration, focusNatural: natural, ...(run.target ? { focusTarget: run.target } : {}),
        ...(credit ? { habitId: habit.id, habitDate: day, habitPeriod: run.habitPeriod ?? "", focusHabitPolicy: policy } : {}),
      });
    }
  }
  function finish(at: number, natural: boolean, save: boolean) {
    if (!session) return;
    if (save) saveSession(session, at, natural);
    session = null;
    if (natural) signal();
    finished = true;
    if (mode === "pomodoro") phase = (phase + 1) % (settings.rounds * 2);
    persist();
    const advance = natural && mode === "pomodoro" && phase !== 0 && (working() ? settings.autoWork : settings.autoBreak);
    if (native) {
      nativeReady = false;
      void repo.flushLocalStorage().then(() => {
        nativeReady = true;
        updateAlarm();
        render();
      }).catch(console.warn);
    } else if (advance) start();
    else render();
  }
  function format(ms: number) {
    const seconds = Math.max(0, Math.ceil(ms / 1000));
    const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
    return parts.slice(parts[0] ? 0 : 1).map(value => String(value).padStart(2, "0")).join(":");
  }
  function tick() {
    const now = Date.now(), run = session;
    const spent = run ? elapsed(run, now) : 0;
    if (native && run && !document.hidden) pullNative();
    if (!native && run && run.runningSince !== null && run.limit !== null && spent >= run.limit) {
      finish(run.runningSince + run.limit - run.elapsed, true, true);
      return;
    }
    const maximum = run ? run.limit : limit();
    const display = maximum === null ? Math.floor(spent / 1000) * 1000 : finished && mode === "timer" ? 0 : maximum - spent;
    const value = format(display);
    find<HTMLOutputElement>("output").value = value;
    clock.style.setProperty("--focus-progress", ((maximum ? Math.min(1, spent / maximum) : 0) * 100) + "%");
    panel.hidden = !run || view.classList.contains("active");
    panelTitle.textContent = [run?.target?.title || labels[mode], mode === "pomodoro" ? find(".focus-phase").textContent : "", value].filter(Boolean).join(" · ");
    panelPause.textContent = run?.runningSince === null ? "Продолжить" : "Пауза";
  }
  function numberField(key: "minutes" | "seconds" | "work" | "short" | "long" | "rounds", title: string, max: number) {
    const label = document.createElement("label"), input = document.createElement("input");
    input.type = "number"; input.min = key === "minutes" || key === "seconds" ? "0" : "1"; input.max = String(max); input.value = String(settings[key]);
    input.disabled = !!session;
    input.onchange = () => {
      if (input.checkValidity() && input.valueAsNumber >= Number(input.min)) {
        settings[key] = Math.floor(input.valueAsNumber); phase = 0; finished = false; persist(); tick();
        if (mode === "timer") reflectDuration();
      } else input.value = String(settings[key]);
    };
    label.append(title, input); fields.append(label);
  }
  function renderHistory() {
    history.replaceChildren();
    const days = new Map<string, Array<ReturnType<OrganizerRepository["entities"]>[number]>>();
    for (const item of repo.entities().filter(item => item.organizerFeature === "focusSession" && !item.deletedAt)
      .sort((a, b) => Number(b.focusStartedAt) - Number(a.focusStartedAt))) {
      const day = String(item.focusDay || localDay(new Date(Number(item.focusStartedAt))));
      if (!days.has(day)) days.set(day, []);
      days.get(day)!.push(item);
    }
    for (const [day, items] of days) {
      const group = document.createElement("li"), heading = document.createElement("h3"), list = document.createElement("ol");
      const seconds = items.reduce((sum, item) => sum + Number(item.focusSeconds), 0);
      const pomodoros = items.filter(item => item.focusMode === "pomodoro" && item.focusNatural === true).length;
      heading.textContent = day + " · " + format(seconds * 1000) + (pomodoros ? " · Помидоры " + pomodoros : "");
      group.append(heading, list);
      for (const item of items) {
        const row = document.createElement("li");
        row.dataset.focusSession = "";
        row.textContent = [new Date(Number(item.focusStartedAt)).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }),
          labels[item.focusMode as Mode], item.title, format(Number(item.focusSeconds) * 1000),
          item.focusNatural ? "По таймеру" : "Остановлен"].join(" · ");
        button(row, "Удалить сеанс", () => {
          const owner = repo.scopeUid();
          void confirmRemoval("сеанс", String(item.title ?? "Фокус")).then(approved => {
            if (approved && owner === repo.scopeUid()) repo.patch(item.id, "assignment", { deletedAt: Date.now() });
          });
        });
        list.append(row);
      }
      history.append(group);
    }
  }
  function togglePause() {
    if (!session) return;
    if (native) { nativeAction("toggle"); return; }
    const now = Date.now();
    if (session.runningSince === null) session.runningSince = now;
    else { session.elapsed = elapsed(session, now); session.runningSince = null; }
    persist(); updateAlarm(); render();
  }
  function stop() {
    if (!session) return;
    const save = working() && (mode === "timer" && target?.kind !== "habit" || window.confirm("Сохранить время сеанса?"));
    if (native) nativeAction(save ? "stop" : "discard");
    else finish(Date.now(), false, save);
  }
  function reflectDuration() {
    presets.querySelectorAll<HTMLButtonElement>("button[data-minutes]").forEach(button => {
      button.setAttribute("aria-pressed", String(settings.minutes === Number(button.dataset.minutes) && settings.seconds === 0));
    });
  }
  function render() {
    modes.replaceChildren(); controls.replaceChildren(); presets.replaceChildren(); fields.replaceChildren();
    for (const value of Object.keys(labels) as Mode[]) {
      const option = button(modes, labels[value], () => { mode = value; phase = 0; finished = false; persist(); render(); });
      option.disabled = !!session;
      option.setAttribute("aria-pressed", String(value === mode));
    }
    find(".focus-link").hidden = !!session;
    find(".focus-target").textContent = target?.title ?? "";
    find(".focus-phase").textContent = mode === "pomodoro"
      ? (working() ? "Концентрация · " + (phase / 2 + 1) + " / " + settings.rounds : phase === settings.rounds * 2 - 1 ? "Длительный перерыв" : "Короткий перерыв")
      : finished ? "Сеанс завершён" : "";
    if (mode === "timer") {
      for (const minutes of [5, 10, 15, 25, 30, 60]) {
        const preset = button(presets, minutes + " мин", () => {
          settings.minutes = minutes; settings.seconds = 0; finished = false; persist(); render();
          presets.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
        });
        preset.disabled = !!session;
        preset.dataset.minutes = String(minutes);
      }
      reflectDuration();
      numberField("minutes", "Минуты", 1440); numberField("seconds", "Секунды", 59);
    }
    if (mode === "pomodoro") {
      numberField("work", "Работа, мин", 1440); numberField("short", "Короткий перерыв, мин", 1440);
      numberField("long", "Длительный перерыв, мин", 1440); numberField("rounds", "Рабочие интервалы", 24);
      for (const [key, title] of [["autoBreak", "Автоматически начинать перерыв"], ["autoWork", "Автоматически начинать работу"]] as const) {
        const label = document.createElement("label"), input = document.createElement("input");
        input.type = "checkbox"; input.checked = settings[key];
        input.onchange = () => { settings[key] = input.checked; persist(); if (session) updateAlarm(); };
        label.append(input, title); fields.append(label);
      }
      const cycleHint = document.createElement("p");
      cycleHint.textContent = "Автоматические переходы действуют до конца текущего цикла. Чтобы начать следующий, нажмите «Начать».";
      fields.append(cycleHint);
    }
    for (const [key, title] of [["signal", "Звук"], ["vibrate", "Вибрация"], ["notify", "Системные уведомления"]] as const) {
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "checkbox"; input.checked = settings[key];
      input.onchange = async () => {
        if (input.checked && key === "notify") {
          input.checked = Capacitor.isNativePlatform()
            ? (await LocalNotifications.requestPermissions()).display === "granted"
            : "Notification" in window && await Notification.requestPermission() === "granted";
        }
        settings[key] = input.checked; persist(); updateAlarm();
      };
      label.append(input, title); fields.append(label);
    }
    if (session) {
      button(controls, session.runningSince === null ? "Продолжить" : "Пауза", togglePause);
      button(controls, mode === "pomodoro" && !working() ? "Пропустить перерыв" : "Остановить", stop);
    } else button(controls, "Начать", () => start());
    const resetLabel = mode === "pomodoro" ? "Сбросить цикл" : "Сбросить";
    const reset = () => {
      if (session && !window.confirm("Сбросить текущий сеанс?")) return;
      session = null; phase = 0; finished = false; target = null; persist(); updateAlarm(); render();
    };
    button(controls, resetLabel, reset).classList.add("focus-reset-desktop");
    const more = document.createElement("details"); more.className = "focus-controls-more";
    const trigger = document.createElement("summary"); trigger.textContent = "⋯"; trigger.setAttribute("aria-label", "Действия таймера");
    more.append(trigger);
    button(more, resetLabel, () => { more.open = false; reset(); });
    controls.append(more);
    renderHistory(); tick();
  }
  const picker = find<HTMLDetailsElement>(".focus-link");
  const search = picker.querySelector("input")!;
  const choices = picker.querySelector("div")!;
  function renderTargets() {
    const query = search.value.trim().toLocaleLowerCase("ru");
    choices.replaceChildren();
    button(choices, "Без привязки", () => { target = null; picker.open = false; render(); });
    const today = localDay();
    const options: Target[] = tasks().map(task => ({ kind: "task", id: String(task.id), title: task.title }));
    for (const habit of readHabits(repo)) {
      if (habit.archived) continue;
      const policy = rulesOn(habit.revisions, today);
      const minutes = policy?.type === "duration" && policy.target
        ? Math.max(0, policy.target - (habit.marks.get(today)?.amount ?? 0)) : undefined;
      options.push({ kind: "habit", id: habit.id, title: habit.title, minutes });
    }
    for (const option of options.filter(item => item.title.toLocaleLowerCase("ru").includes(query)).slice(0, 30)) {
      button(choices, (option.kind === "task" ? "Дело · " : "Привычка · ") + option.title, () => {
        linkTarget(option, false); picker.open = false;
      });
    }
  }
  picker.ontoggle = () => { if (picker.open) renderTargets(); };
  search.oninput = renderTargets;
  function linkTarget(next: Target, resetMode: boolean) {
    if (resetMode) { mode = "timer"; phase = 0; }
    target = next; finished = false;
    if (mode === "timer" && next.minutes && next.minutes > 0) {
      const seconds = Math.ceil(next.minutes * 60);
      settings.minutes = Math.floor(seconds / 60);
      settings.seconds = seconds % 60;
    }
    persist();
    render();
  }
  load();
  if (native) pullNative(true);
  render();
  window.addEventListener("storage", event => {
    if (event.key === key()) { load(); render(); }
  });
  window.setInterval(tick, 250);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { pullNative(); tick(); } });
  return {
    refresh() {
      if (scope !== repo.scopeUid()) { scope = repo.scopeUid(); load(); pullNative(true); render(); }
      else renderHistory();
    },
    link(next: Target) {
      if (session && !window.confirm("Отменить текущий сеанс и выбрать другое занятие?")) { open(); return; }
      if (session) { session = null; persist(); updateAlarm(); }
      linkTarget(next, true);
      open();
    },
  };
}
