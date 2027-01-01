import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("Android native contract", () => {
  it("keeps mobile window, notification and reboot permissions explicit", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:windowSoftInputMode="adjustResize"');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
    expect(manifest).toContain('android.permission.RECEIVE_BOOT_COMPLETED');
    expect(manifest).toContain('android.permission.SCHEDULE_EXACT_ALARM');
    expect(manifest).toContain('android.permission.RECORD_AUDIO');
    expect(manifest).toContain('android.permission.USE_BIOMETRIC');
  });

  it("keeps system bars in CSS inset mode from the first Android frame", () => {
    const config = read("capacitor.config.ts");
    const activity = read("android/app/src/main/java/com/segodnya/app/MainActivity.java");
    expect(config).toContain('initialViewportFitValueHint: "cover"');
    expect(config).toContain('insetsHandling: "css"');
    expect(activity).toContain("EdgeToEdge.enable(this);");
    const html = read("index.html");
    expect(html).toContain(".layout main{display:block;width:100%;height:100%;min-height:0;max-height:100%;margin:0;padding:20px 16px");
    expect(html).toContain("overflow-y:auto;overscroll-behavior-y:contain;-webkit-overflow-scrolling:touch");
  });

  it("verifies downloaded update integrity and signer before opening Android installer", () => {
    const updater = read("android/app/src/main/java/com/segodnya/app/AndroidUpdaterPlugin.java");
    expect(updater).toContain('MessageDigest.getInstance("SHA-256")');
    expect(updater).toContain("sameSigner(installed, archive)");
    expect(updater).toContain("UpdateIntegrity.verify(zipFile, expectedSha256)");
    expect(updater).toContain("Подпись обновления не совпадает");
  });
});
