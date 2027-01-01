import { Capacitor, registerPlugin } from "@capacitor/core";

interface AndroidUpdaterPlugin {
  installUpdate(options: { url: string; expectedSha256: string; expectedVersionCode: number; expectedVersionName: string }): Promise<{ permissionRequired: boolean }>;
}

const nativeUpdater = registerPlugin<AndroidUpdaterPlugin>("AndroidUpdater");

export const androidUpdater = {
  async install(url: string, expectedSha256: string, expectedVersionCode: number, expectedVersionName: string): Promise<{ permissionRequired: boolean }> {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") {
      throw new Error("Установка APK доступна только в приложении Android.");
    }
    return nativeUpdater.installUpdate({ url, expectedSha256, expectedVersionCode, expectedVersionName });
  },
};
