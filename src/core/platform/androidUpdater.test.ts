import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  native: true,
  platform: "android",
  installUpdate: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => mocks.native, getPlatform: () => mocks.platform },
  registerPlugin: () => ({ installUpdate: mocks.installUpdate }),
}));

import { androidUpdater } from "./androidUpdater";

describe("Android updater bridge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.native = true;
    mocks.platform = "android";
    mocks.installUpdate.mockResolvedValue({ permissionRequired: false });
  });

  it("passes the APK digest and expected version to native verification", async () => {
    const sha = "a".repeat(64);
    await androidUpdater.install("https://app.segodnya.example/downloads/segodnya-android-1.0.0.apk", sha, 100, "1.0.0");
    expect(mocks.installUpdate).toHaveBeenCalledWith({
      url: "https://app.segodnya.example/downloads/segodnya-android-1.0.0.apk",
      expectedSha256: sha,
      expectedVersionCode: 100, expectedVersionName: "1.0.0",
    });
  });

  it("refuses installation outside Android", async () => {
    mocks.native = false;
    await expect(androidUpdater.install("https://app.segodnya.example/downloads/segodnya-android-1.0.0.apk", "a".repeat(64), 100, "1.0.0"))
      .rejects.toThrow("только в приложении Android");
  });
});
