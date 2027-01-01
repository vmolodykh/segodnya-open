import "./quickEntry.css";

type EntryKind = "task" | "event" | "note" | "reminder";
export type QuickEntryActions = Record<EntryKind, () => void>;

const entries = [
  ["task", "Дело", "В список дел"],
  ["event", "Событие", "На дату в календаре"],
  ["note", "Заметка", "В раздел «Заметки»"],
  ["reminder", "Напоминание", "С датой и временем"],
] as const;

export function setupQuickEntry(trigger: HTMLButtonElement | null, actions: QuickEntryActions, voice?: () => void): void {
  if (!trigger) return;
  const dialog = document.createElement("dialog");
  dialog.id = "quickEntryDialog";
  dialog.className = "quick-entry-dialog";
  dialog.setAttribute("aria-labelledby", "quickEntryTitle");
  const title = document.createElement("h2");
  title.id = "quickEntryTitle";
  title.textContent = "Добавить запись";
  dialog.append(title);
  entries.forEach(([kind, label, help], index) => {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.className = "quick-entry-option";
    const name = document.createElement("strong");
    name.textContent = label;
    const description = document.createElement("span");
    description.textContent = help;
    description.id = "quickEntry-" + kind + "-help";
    choice.setAttribute("aria-label", label);
    choice.setAttribute("aria-describedby", description.id);
    choice.append(name, description);
    choice.autofocus = index === 0;
    choice.addEventListener("click", () => {
      dialog.close();
      actions[kind]();
    });
    dialog.append(choice);
  });
  if (voice) {
    const voiceButton = document.createElement("button");
    voiceButton.type = "button";
    voiceButton.className = "quick-entry-option quick-entry-voice";
    voiceButton.textContent = "Голосовой ввод";
    voiceButton.onclick = () => { dialog.close(); voice(); };
    dialog.append(voiceButton);
  }
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "quick-entry-cancel";
  cancel.textContent = "Отмена";
  cancel.addEventListener("click", () => dialog.close());
  dialog.append(cancel);
  document.body.append(dialog);
  trigger.setAttribute("aria-label", "Добавить запись");
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-controls", dialog.id);
  trigger.addEventListener("click", () => { if (!dialog.open) dialog.showModal(); });
  trigger.hidden = false;
}
