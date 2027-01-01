import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const manifestPath = fileURLToPath(new URL("../public/version.json", import.meta.url));
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

if (!/^\d+\.\d+\.\d+$/.test(manifest.versionName) || !Number.isSafeInteger(manifest.versionCode) || manifest.versionCode < 1) {
  throw new Error("public/version.json must define a valid versionName and positive versionCode");
}
if (manifest.androidZipSha256 !== undefined && !/^[A-Fa-f0-9]{64}$/.test(manifest.androidZipSha256)) {
  throw new Error("public/version.json androidZipSha256 must be a 64-character SHA-256 when present");
}

export const releaseDefines = {
  __APP_VERSION__: JSON.stringify(manifest.versionName),
  __APP_BUILD__: String(manifest.versionCode),
};

