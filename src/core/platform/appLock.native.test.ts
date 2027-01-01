import { beforeEach, describe, expect, it, vi } from "vitest";

const nativeStore = vi.hoisted(() => ({ config: null as Record<string, unknown> | null, canMigrateLegacy: false }));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({
    async load() { return nativeStore.config ? { config: nativeStore.config, canMigrateLegacy: false } : { canMigrateLegacy: nativeStore.canMigrateLegacy }; },
    async save({ config }: { config: Record<string, unknown> }) { nativeStore.config = config; },
    async clear() { nativeStore.config = null; },
  }),
}));

import { appLock } from "./appLock";

beforeEach(() => {
  nativeStore.config = null;
  nativeStore.canMigrateLegacy = false;
  localStorage.clear();
});

describe("Android app lock storage", () => {
  it("keeps the verifier out of WebView localStorage", async () => {
    await appLock.saveSecret("password", "private-test-pass");

    expect(nativeStore.config).toMatchObject({ method: "password" });
    expect(nativeStore.config?.verifier).toBeTruthy();
    expect(localStorage.getItem("segodnya.app-lock.v1")).toBeNull();
    expect(await appLock.verifySecret("private-test-pass")).toBe(true);
  });

  it("moves an existing device lock to the native store on first launch", async () => {
    const legacy = { method: "pattern", salt: "c2FsdA==", verifier: "dmVyaWZpZXI=" };
    nativeStore.canMigrateLegacy = true;
    localStorage.setItem("segodnya.app-lock.v1", JSON.stringify(legacy));

    await expect(appLock.loadConfig()).resolves.toEqual(legacy);

    expect(nativeStore.config).toEqual(legacy);
    expect(localStorage.getItem("segodnya.app-lock.v1")).toBeNull();
  });

  it("does not restore an old per-device lock on a fresh installation", async () => {
    localStorage.setItem("segodnya.app-lock.v1", JSON.stringify({ method: "biometric" }));

    await expect(appLock.loadConfig()).resolves.toBeNull();

    expect(nativeStore.config).toBeNull();
    expect(localStorage.getItem("segodnya.app-lock.v1")).toBeNull();
  });

  it("removes the native per-device lock without leaving a WebView copy", async () => {
    nativeStore.config = { method: "biometric" };

    await appLock.disable();

    expect(nativeStore.config).toBeNull();
    expect(localStorage.getItem("segodnya.app-lock.v1")).toBeNull();
  });
});
