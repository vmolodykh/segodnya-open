import { describe, expect, it } from "vitest";
import { checkAndroidRelease, releaseManifestSchema } from "./releases";
const release = { versionName: "1.0.1", versionCode: 101, packageName: "com.segodnya.app", androidApkUrl: "https://app.segodnya.example/downloads/segodnya-android-1.0.1.apk", androidApkSha256: "a".repeat(64), androidApkSize: 5000000, signerSha256: "b".repeat(64) };
describe("Android release boundary", () => {
  it("requires a newer Android code", async () => {
    const fetcher = (async () => new Response(JSON.stringify(release))) as typeof fetch;
    expect((await checkAndroidRelease(100, fetcher))?.versionCode).toBe(101);
    expect(await checkAndroidRelease(101, fetcher)).toBeNull();
    expect(await checkAndroidRelease(102, fetcher)).toBeNull();
  });
  it("rejects wrong package, untrusted URLs, missing integrity and oversized files", () => {
    for (const patch of [{ packageName: "com.dela.app" }, { androidApkUrl: "http://app.segodnya.example/downloads/segodnya-android-1.0.1.apk" }, { androidApkUrl: "https://example.com/test.apk" }, { androidApkSha256: "" }, { androidApkSize: 200000000 }]) expect(() => releaseManifestSchema.parse({ ...release, ...patch })).toThrow();
  });
});
