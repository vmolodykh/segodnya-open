import type { RegisterSWOptions } from "vite-plugin-pwa/types";

type RegisterServiceWorker = (options?: RegisterSWOptions) => (reloadPage?: boolean) => Promise<void>;
type Listener = (available: boolean) => void;

export function createPwaUpdater(
  registerSW: RegisterServiceWorker,
  hasServiceWorker: () => boolean = () => typeof navigator !== "undefined" && "serviceWorker" in navigator,
) {
  let updateSW: ((reloadPage?: boolean) => Promise<void>) | undefined;
  let registration: ServiceWorkerRegistration | undefined;
  let available = false;
  const listeners = new Set<Listener>();

  function publishAvailability(value: boolean) {
    available = value;
    for (const listener of listeners) listener(available);
  }

  return {
    start(): void {
      if (updateSW || !hasServiceWorker()) return;
      updateSW = registerSW({
        immediate: true,
        onRegisteredSW: (_scriptUrl, currentRegistration) => { registration = currentRegistration; },
        onNeedRefresh: () => publishAvailability(true),
      });
    },

    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      listener(available);
      return () => { listeners.delete(listener); };
    },

    async applyUpdate(): Promise<void> {
      if (!updateSW || !registration) throw new Error("Служба обновления веб-приложения ещё запускается. Повтори через несколько секунд.");
      await registration.update();
      if (!registration.waiting) {
        const installing = registration.installing;
        if (installing) {
          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(() => reject(new Error("Загрузка новой веб-версии заняла слишком много времени.")), 20_000);
            const finish = (error?: Error) => {
              window.clearTimeout(timeout);
              installing.removeEventListener("statechange", onStateChange);
              if (error) reject(error); else resolve();
            };
            const onStateChange = () => {
              if (installing.state === "installed") finish();
              else if (installing.state === "redundant") finish(new Error("Не удалось подготовить новую веб-версию."));
            };
            installing.addEventListener("statechange", onStateChange);
            onStateChange();
          });
        }
      }
      if (!registration.waiting && !available) throw new Error("Новой веб-версии пока нет. Страница уже актуальна.");
      await updateSW(true);
      publishAvailability(false);
    },
  };
}
