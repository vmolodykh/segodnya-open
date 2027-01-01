import { Capacitor, registerPlugin } from "@capacitor/core";

export type AppLockMethod = "password" | "pattern" | "biometric";
export type AppLockConfig = { method: AppLockMethod; salt?: string; verifier?: string; credentialId?: string };

const STORAGE_KEY = "segodnya.app-lock.v1";
const encoder = new TextEncoder();
const nativeLockStore = registerPlugin<{
  load(): Promise<{ config?: AppLockConfig; canMigrateLegacy?: boolean }>;
  save(options: { config: AppLockConfig }): Promise<void>;
  clear(): Promise<void>;
}>("AppLockStore");
let nativeConfigCache: AppLockConfig | null | undefined;

function bytesToBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}
function base64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
function base64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}
function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  return base64ToBytes(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}
function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}
function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}
function parseConfig(value: unknown): AppLockConfig | null {
  if (typeof value !== "object" || value === null || !("method" in value)) return null;
  const config = value as Partial<AppLockConfig>;
  if ((config.method === "password" || config.method === "pattern") && typeof config.salt === "string" && typeof config.verifier === "string") return config as AppLockConfig;
  if (config.method === "biometric" && (config.credentialId === undefined || typeof config.credentialId === "string")) return config as AppLockConfig;
  return null;
}
function readConfig(): AppLockConfig | null {
  try { return parseConfig(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")); }
  catch { return null; }
}
async function saveConfig(config: AppLockConfig): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await nativeLockStore.save({ config });
    nativeConfigCache = config;
    localStorage.removeItem(STORAGE_KEY);
  } else localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  window.dispatchEvent(new Event("segodnya-lock-changed"));
}
async function deriveVerifier(secret: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: asArrayBuffer(salt), iterations: 210_000, hash: "SHA-256" }, key, 256);
  return new Uint8Array(bits);
}

export const appLock = {
  getConfig(): AppLockConfig | null {
    return Capacitor.isNativePlatform() ? nativeConfigCache ?? null : readConfig();
  },
  async loadConfig(): Promise<AppLockConfig | null> {
    if (!Capacitor.isNativePlatform()) return readConfig();
    const stored = await nativeLockStore.load();
    let config = parseConfig(stored.config);
    if (!config) {
      const legacy = stored.canMigrateLegacy ? readConfig() : null;
      if (legacy) {
        await nativeLockStore.save({ config: legacy });
        config = legacy;
      }
      localStorage.removeItem(STORAGE_KEY);
    }
    nativeConfigCache = config;
    return config;
  },
  async saveSecret(method: Exclude<AppLockMethod, "biometric">, secret: string): Promise<void> {
    const salt = randomBytes(16);
    const verifier = await deriveVerifier(secret, salt);
    await saveConfig({ method, salt: bytesToBase64(salt), verifier: bytesToBase64(verifier) });
  },
  async verifySecret(secret: string): Promise<boolean> {
    const config = await this.loadConfig();
    if (!config?.salt || !config.verifier) return false;
    const actual = await deriveVerifier(secret, base64ToBytes(config.salt));
    const expected = base64ToBytes(config.verifier);
    if (actual.length !== expected.length) return false;
    let difference = 0;
    for (let index = 0; index < actual.length; index++) difference |= actual[index] ^ expected[index];
    return difference === 0;
  },
  async registerBiometric(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      const { BiometricAuth } = await import("@aparajita/capacitor-biometric-auth");
      const info = await BiometricAuth.checkBiometry();
      if (!info.isAvailable) throw new Error("На устройстве не настроен отпечаток пальца или другой биометрический способ разблокировки.");
      await BiometricAuth.authenticate({ reason: "Подтверди включение блокировки Сегодня", allowDeviceCredential: true, androidTitle: "Блокировка Сегодня", androidSubtitle: "Подтверди личность для защиты приложения" });
      await saveConfig({ method: "biometric" });
    } else {
      if (!window.isSecureContext || !navigator.credentials || !window.PublicKeyCredential) throw new Error("Биометрическая разблокировка доступна в защищённом браузере с настроенным устройством.");
      const credential = await navigator.credentials.create({ publicKey: {
        challenge: asArrayBuffer(randomBytes(32)),
        rp: { name: "Сегодня", id: window.location.hostname },
        user: { id: asArrayBuffer(randomBytes(16)), name: "local-user", displayName: "Пользователь Сегодня" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
        timeout: 60_000,
        attestation: "none",
      } });
      if (!(credential instanceof PublicKeyCredential)) throw new Error("Настройка биометрии отменена.");
      await saveConfig({ method: "biometric", credentialId: base64Url(new Uint8Array(credential.rawId)) });
    }
  },
  async authenticateBiometric(): Promise<void> {
    const config = await this.loadConfig();
    if (Capacitor.isNativePlatform()) {
      const { BiometricAuth } = await import("@aparajita/capacitor-biometric-auth");
      await BiometricAuth.authenticate({ reason: "Разблокируй приложение Сегодня", allowDeviceCredential: true, androidTitle: "Сегодня заблокировано", androidSubtitle: "Подтверди личность для продолжения" });
      return;
    }
    if (!config?.credentialId || !navigator.credentials) throw new Error("Биометрический ключ не найден. Отключи блокировку и настрой её снова.");
    const credential = await navigator.credentials.get({ publicKey: {
      challenge: asArrayBuffer(randomBytes(32)),
      allowCredentials: [{ type: "public-key", id: asArrayBuffer(fromBase64Url(config.credentialId)) }],
      userVerification: "required",
      timeout: 60_000,
    } });
    if (!(credential instanceof PublicKeyCredential)) throw new Error("Биометрическая проверка не пройдена.");
  },
  async disable(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      await nativeLockStore.clear();
      nativeConfigCache = null;
    } else localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new Event("segodnya-lock-changed"));
  },
};
