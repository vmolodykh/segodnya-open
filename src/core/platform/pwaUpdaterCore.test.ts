import { describe, expect, it, vi } from "vitest";
import type { RegisterSWOptions } from "vite-plugin-pwa/types";
import { createPwaUpdater } from "./pwaUpdaterCore";

describe("PWA updater", () => {
  it("registers on supported browsers and publishes when an update waits", async () => {
    let options: RegisterSWOptions | undefined;
    const activate = vi.fn(async () => {});
    const registration = {
      waiting: {} as ServiceWorker,
      installing: null,
      update: vi.fn(async () => {}),
    } as unknown as ServiceWorkerRegistration;
    const updater = createPwaUpdater((nextOptions) => {
      options = nextOptions;
      return activate;
    }, () => true);
    const listener = vi.fn();

    updater.start();
    expect(options?.immediate).toBe(true);
    options?.onRegisteredSW?.("/sw.js", registration);
    const unsubscribe = updater.subscribe(listener);
    options?.onNeedRefresh?.();
    expect(listener).toHaveBeenNthCalledWith(1, false);
    expect(listener).toHaveBeenNthCalledWith(2, true);

    await updater.applyUpdate();

    expect(registration.update).toHaveBeenCalledOnce();
    expect(activate).toHaveBeenCalledWith(true);
    expect(listener).toHaveBeenLastCalledWith(false);
    unsubscribe();
  });

  it("does not register when service workers are unsupported", () => {
    const register = vi.fn(() => vi.fn(async () => {}));
    createPwaUpdater(register, () => false).start();
    expect(register).not.toHaveBeenCalled();
  });

  it("waits for an installing worker before asking it to activate", async () => {
    let options: RegisterSWOptions | undefined;
    let state: ServiceWorkerState = "installing";
    const installing = new EventTarget() as ServiceWorker;
    Object.defineProperty(installing, "state", { get: () => state });
    const activate = vi.fn(async () => {});
    const registration = {
      waiting: null,
      installing,
      update: vi.fn(async () => {
        state = "installed";
        installing.dispatchEvent(new Event("statechange"));
      }),
    } as unknown as ServiceWorkerRegistration;
    const updater = createPwaUpdater((nextOptions) => {
      options = nextOptions;
      return activate;
    }, () => true);
    updater.start();
    options?.onRegisteredSW?.("/sw.js", registration);
    options?.onNeedRefresh?.();

    await updater.applyUpdate();

    expect(registration.update).toHaveBeenCalledOnce();
    expect(activate).toHaveBeenCalledWith(true);
  });

  it("reports when the page is current and no waiting worker exists", async () => {
    let options: RegisterSWOptions | undefined;
    const registration = {
      waiting: null,
      installing: null,
      update: vi.fn(async () => {}),
    } as unknown as ServiceWorkerRegistration;
    const updater = createPwaUpdater((nextOptions) => {
      options = nextOptions;
      return vi.fn(async () => {});
    }, () => true);
    updater.start();
    options?.onRegisteredSW?.("/sw.js", registration);

    await expect(updater.applyUpdate()).rejects.toThrow("Страница уже актуальна");
  });
});
