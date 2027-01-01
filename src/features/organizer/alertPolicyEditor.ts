import { Capacitor } from "@capacitor/core";
import { alertPolicySchema, readAlertPolicy } from "./alertPolicy";
import { fullScreenAlarmAccess } from "./notifications";

export function createAlertPolicyEditor(initial: unknown) {
  const policy = readAlertPolicy(initial);
  const element = document.createElement("fieldset");
  element.className = "reminder-alert-policy";
  element.innerHTML = '<legend>Режим напоминания</legend><label>Режим<select aria-label="Режим"><option value="normal">Обычный</option><option value="persistent">Настойчивый</option><option value="alarm">Будильник</option></select></label><div><label>Повтор через, мин<input type="number" min="5" max="1440" required></label><label>Отложить на, мин<input type="number" min="5" max="1440" required></label><label><input type="checkbox">Звук</label><label><input type="checkbox">Вибрация</label><label><input type="checkbox">Учитывать тихие часы</label></div>';
  const mode = element.querySelector("select")!;
  const details = element.querySelector("div")!;
  const [repeat, snooze, sound, vibration, quiet] = element.querySelectorAll("input");
  mode.value = policy.mode;
  repeat.value = String(policy.repeatMinutes);
  snooze.value = String(policy.snoozeMinutes);
  sound.checked = policy.sound;
  vibration.checked = policy.vibration;
  quiet.checked = policy.respectQuietHours;
  const note = document.createElement("p");
  const enable = document.createElement("button");
  enable.type = "button";
  enable.textContent = "Настройки полноэкранных уведомлений";
  const android = Capacitor.getPlatform() === "android";
  details.append(note, enable);
  enable.onclick = () => {
    void fullScreenAlarmAccess(true).catch(() => {
      note.textContent = "Откройте настройки уведомлений Android для приложения.";
    });
  };
  const update = () => {
    details.hidden = mode.value === "normal";
    note.hidden = mode.value !== "alarm" && android;
    enable.hidden = true;
    if (!android) {
      note.textContent = "Настройки синхронизируются с Android. Закрытый браузер может пропустить уведомления.";
    } else if (mode.value === "alarm") {
      note.textContent = "Android управляет полноэкранным показом и видимостью на экране блокировки.";
      void fullScreenAlarmAccess().then(({ available }) => {
        if (mode.value !== "alarm" || available) return;
        note.textContent = "Полноэкранный показ выключен. Android покажет приоритетное уведомление.";
        enable.hidden = false;
      }).catch(() => { /* The existing notification settings remain available. */ });
    }
  };
  mode.onchange = update;
  update();
  return { element, read: () => mode.value === "normal" ? undefined : alertPolicySchema.parse({
    mode: mode.value, repeatMinutes: repeat.valueAsNumber, snoozeMinutes: snooze.valueAsNumber,
    sound: sound.checked, vibration: vibration.checked, respectQuietHours: quiet.checked,
  }) };
}
