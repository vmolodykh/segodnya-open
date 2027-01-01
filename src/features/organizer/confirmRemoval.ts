export function confirmRemoval(kind: string, title: string, consequence = ""): Promise<boolean> {
  const dialog = document.createElement("dialog");
  dialog.className = "category-management-dialog";
  dialog.setAttribute("aria-labelledby", "removal-heading");
  const form = document.createElement("form");
  form.method = "dialog";
  const heading = document.createElement("h2");
  heading.id = "removal-heading";
  heading.textContent = `Удалить ${kind} «${title.trim() || "Без названия"}»?`;
  form.append(heading);
  if (consequence) {
    const description = document.createElement("p");
    description.textContent = consequence;
    form.append(description);
  }
  const actions = document.createElement("div");
  actions.className = "settings-actions";
  const cancel = document.createElement("button");
  cancel.className = "account-btn";
  cancel.value = "cancel";
  cancel.autofocus = true;
  cancel.textContent = "Отмена";
  const remove = document.createElement("button");
  remove.className = "account-btn danger";
  remove.value = "remove";
  remove.textContent = "Удалить";
  actions.append(cancel, remove);
  form.append(actions);
  dialog.append(form);
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "remove");
    }, { once: true });
    dialog.showModal();
  });
}
