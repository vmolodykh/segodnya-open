import { beforeEach, describe, expect, it, vi } from "vitest";

describe("local device identity", () => {
  beforeEach(() => {
    localStorage.removeItem("segodnya.device.id");
    vi.resetModules();
  });

  it("persists one installation id across module reloads", async () => {
    const firstModule = await import("./deviceIdentity");
    const firstId = firstModule.localDeviceId();
    expect(localStorage.getItem("segodnya.device.id")).toBe(firstId);

    vi.resetModules();
    const reloadedModule = await import("./deviceIdentity");
    expect(reloadedModule.localDeviceId()).toBe(firstId);
  });
});
