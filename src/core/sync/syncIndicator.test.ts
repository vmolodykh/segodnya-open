import { describe, expect, it } from "vitest";
import { getSyncIndicator } from "./syncIndicator";

const idle = { state: "idle" as const, lastSyncAt: "2026-09-29T12:00:00.000Z", error: null };

describe("main-screen sync indicator", () => {
  it("shows local mode when no account is signed in", () => {
    expect(getSyncIndicator({ authenticated: false, online: true })).toMatchObject({
      state: "local",
      label: "Локально",
      description: "Войди в Google-аккаунт, чтобы включить синхронизацию.",
    });
  });

  it("shows offline, active, queued, failed, and completed sync states", () => {
    expect(getSyncIndicator({ authenticated: true, online: false, status: idle }).state).toBe("offline");
    expect(getSyncIndicator({ authenticated: true, online: true, status: { ...idle, state: "syncing" } }).state).toBe("syncing");
    expect(getSyncIndicator({ authenticated: true, online: true, status: idle, queueLength: 2 }).state).toBe("pending");
    expect(getSyncIndicator({ authenticated: true, online: true, status: idle, failedOperations: 1 }).state).toBe("error");
    expect(getSyncIndicator({ authenticated: true, online: true, status: idle }).state).toBe("synced");
    expect(getSyncIndicator({ authenticated: true, online: true, status: idle })).toMatchObject({
      label: "Синхронизировано",
      description: expect.stringContaining("Последняя синхронизация:"),
    });
  });

  it("does not claim that a never-synced account is already in sync", () => {
    expect(getSyncIndicator({ authenticated: true, online: true, status: { state: "idle", lastSyncAt: null, error: null } })).toMatchObject({ state: "connecting", label: "Подключаем…" });
  });
});
