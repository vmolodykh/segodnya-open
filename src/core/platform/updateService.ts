import { z } from "zod";

export const APP_VERSION = __APP_VERSION__;
export const APP_BUILD = __APP_BUILD__;
export const RELEASE_MANIFEST_URL = "https://app.segodnya.example/release.json";

export const releaseManifestSchema = z.object({
  versionName: z.string().regex(/^\d+\.\d+\.\d+$/),
  versionCode: z.number().int().positive(),
  packageName: z.literal("com.segodnya.app"),
  androidApkUrl: z.string().url().refine((value) => { let url: URL; try { url = new URL(value); } catch { return false; } return ["https://app.segodnya.example", "https://downloads.segodnya.example"].includes(url.origin) && /^\/downloads\/segodnya-android-\d+\.\d+\.\d+\.apk$/.test(url.pathname) && !url.username && !url.password && !url.search && !url.hash; }, "Недопустимый адрес APK"),
  androidApkSha256: z.string().regex(/^[A-Fa-f0-9]{64}$/),
  androidApkSize: z.number().int().positive().max(150 * 1024 * 1024),
  signerSha256: z.string().regex(/^[A-Fa-f0-9]{64}$/),
  releaseNotes: z.string().default(""),
  releasedAt: z.iso.datetime().optional(),
}).refine(release => release.androidApkUrl.endsWith(`/downloads/segodnya-android-${release.versionName}.apk`),
  { message: "Имя APK не соответствует версии", path: ["androidApkUrl"] });

export type ReleaseInfo = z.infer<typeof releaseManifestSchema>;
export function parseAndroidRelease(installedCode: number, value: unknown): ReleaseInfo | null {
  const release = releaseManifestSchema.parse(value);
  return release.versionCode > installedCode ? release : null;
}
export async function checkAndroidRelease(installedCode: number, fetcher: typeof fetch = fetch): Promise<ReleaseInfo | null> {
  const response = await fetcher(RELEASE_MANIFEST_URL, { cache: "no-store" });
  if (!response.ok) throw new Error("Не удалось получить сведения об обновлении");
  return parseAndroidRelease(installedCode, await response.json());
}

export const updateService = {
  async check(fetcher: typeof fetch = fetch): Promise<{ release: ReleaseInfo; updateAvailable: boolean }> {
    const response = await fetcher(RELEASE_MANIFEST_URL, { cache: "no-store" });
    if (!response.ok) throw new Error("Не удалось получить сведения о версии");
    const release = releaseManifestSchema.parse(await response.json());
    return {
      release,
      // Android installation is gated by versionCode; a newer display label
      // with the same code cannot be installed as an update.
      updateAvailable: release.versionCode > APP_BUILD,
    };
  },
};


