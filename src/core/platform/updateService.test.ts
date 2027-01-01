import { describe, expect, it, vi } from "vitest";
import { APP_BUILD, APP_VERSION, RELEASE_MANIFEST_URL, updateService } from "./updateService";
import version from "../../../public/version.json";

const manifest = (versionName = APP_VERSION, versionCode = APP_BUILD) => ({
  versionName,
  versionCode,
  androidApkUrl: `https://downloads.segodnya.example/downloads/segodnya-android-${versionName}.apk`,
  packageName: "com.segodnya.app", androidApkSize: 5000000, signerSha256: "b".repeat(64),
  releaseNotes: "",
  androidApkSha256: "a".repeat(64),
});

describe("updateService", () => {
  it("embeds the current release manifest version in the installed app", () => {
    expect(APP_VERSION).toBe(version.versionName);
    expect(APP_BUILD).toBe(version.versionCode);
  });

  it("reports when a newer Android build is published", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(manifest("1.0.1", APP_BUILD + 1)), { status: 200 }));
    const result = await updateService.check(fetcher);
    expect(fetcher).toHaveBeenCalledWith(RELEASE_MANIFEST_URL, { cache: "no-store" });
    expect(result.updateAvailable).toBe(true);
  });

  it("does not report the installed build as an update", async () => {
    const result = await updateService.check(async () => new Response(JSON.stringify(manifest()), { status: 200 }));
    expect(result.updateAvailable).toBe(false);
  });

  it("does not offer an update when only the display version changes without a new Android build", async () => {
    const result = await updateService.check(async () => new Response(JSON.stringify(manifest("1.0.0", APP_BUILD)), { status: 200 }));
    expect(result.updateAvailable).toBe(false);
  });

  it("rejects another downloads host or embedded credentials", async () => {
    for (const androidApkUrl of ["https://downloads.segodnya.example.evil.test/downloads/segodnya-android-1.0.0.apk", "https://user@downloads.segodnya.example/downloads/segodnya-android-1.0.0.apk"]) await expect(updateService.check(async () => new Response(JSON.stringify({...manifest(), androidApkUrl}), {status:200}))).rejects.toThrow();
  });

  it("rejects a trusted file whose name disagrees with the displayed version", async () => {
    const invalid = { ...manifest(), androidApkUrl: manifest("9.0.0").androidApkUrl };
    await expect(updateService.check(async () => new Response(JSON.stringify(invalid)))).rejects.toThrow();
  });

  it("rejects an invalid release manifest", async () => {
    await expect(updateService.check(async () => new Response(JSON.stringify({ versionName: "latest" }), { status: 200 }))).rejects.toThrow();
  });

  it("rejects a malformed Android APK hash", async () => {
    const invalid = { ...manifest(), androidApkSha256: "not-a-sha" };
    await expect(updateService.check(async () => new Response(JSON.stringify(invalid), { status: 200 }))).rejects.toThrow();
  });
});
