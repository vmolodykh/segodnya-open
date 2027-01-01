import { Capacitor, registerPlugin } from "@capacitor/core";
import type { User } from "firebase/auth";
import { DRIVE_FILE_SCOPE, type DriveAccess } from "./driveApi";

const OPENID_SCOPES = [DRIVE_FILE_SCOPE, "openid", "email"];
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

type NativeDriveAuth = {
  requestAccessToken(options: { scopes: string[]; allowInteraction: boolean }): Promise<{ accessToken?: string; needsUserAction?: boolean }>;
};
const NativeDriveAuthorization = registerPlugin<NativeDriveAuth>("GoogleDriveAuthorization");

type TokenResponse = { access_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
export type DriveTokenRequester = (allowInteraction: boolean) => Promise<{ token: string; expiresAt: number }>;
type GoogleIdentity = { accounts?: { oauth2?: { initTokenClient(options: {
  client_id: string; scope: string; callback(response: TokenResponse): void; error_callback?(error: { type?: string }): void;
}): { requestAccessToken(options?: { prompt?: string }): void } } } };

declare global { interface Window { google?: GoogleIdentity } }

export class DriveConsentRequired extends Error {}

let currentAccess: DriveAccess | null = null;
let scriptPromise: Promise<void> | null = null;

function clearToken(): void { currentAccess = null; }

function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true; script.defer = true;
    script.onload = () => window.google?.accounts?.oauth2 ? resolve() : reject(new Error("Не удалось загрузить Google Identity Services"));
    script.onerror = () => reject(new Error("Не удалось загрузить Google Identity Services. Проверьте интернет."));
    document.head.appendChild(script);
  }).catch((error) => { scriptPromise = null; throw error; });
  return scriptPromise!;
}

async function requestWebToken(allowInteraction: boolean): Promise<{ token: string; expiresAt: number }> {
  if (!allowInteraction) throw new DriveConsentRequired("Для продолжения нажмите «Переподключить Google Диск».");
  const clientId = import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined;
  if (!clientId) throw new Error("Для Google Диска не настроен OAuth Web Client ID. Требуется настройка OAuth в Google Cloud Console.");
  await loadGoogleIdentity();
  return await new Promise((resolve, reject) => {
    const client = window.google!.accounts!.oauth2!.initTokenClient({
      client_id: clientId,
      scope: OPENID_SCOPES.join(" "),
      callback: (response) => {
        if (!response.access_token) { reject(new Error(response.error_description || "Google не выдал доступ к Диску")); return; }
        const granted = new Set((response.scope || "").split(/\s+/).filter(Boolean));
        if (!granted.has(DRIVE_FILE_SCOPE)) { reject(new Error("Google не предоставил разрешение на файлы приложения")); return; }
        resolve({ token: response.access_token, expiresAt: Date.now() + Math.max(60, Number(response.expires_in) || 3600) * 1000 });
      },
      error_callback: (error) => reject(new Error(error.type === "popup_failed_to_open" ? "Браузер заблокировал окно Google. Разрешите всплывающие окна и повторите." : "Не удалось получить разрешение Google Диска")),
    });
    client.requestAccessToken({ prompt: "" });
  });
}

export async function requestNativeToken(allowInteraction: boolean): Promise<{ token: string; expiresAt: number }> {
  const result = await NativeDriveAuthorization.requestAccessToken({ scopes: OPENID_SCOPES, allowInteraction });
  if (result.needsUserAction) throw new DriveConsentRequired("Google просит подтвердить доступ к Диску. Нажмите «Подключить Google Диск».");
  if (!result.accessToken) throw new Error("Google не выдал токен доступа к Диску");
  return { token: result.accessToken, expiresAt: Date.now() + 50 * 60 * 1000 };
}

export async function assertSameGoogleAccount(token: string, user: User): Promise<void> {
  const providerUid = user.providerData.find((provider) => provider.providerId === "google.com")?.uid;
  if (!providerUid) throw new Error("Сначала войдите в приложение через Google. Резервирование Диска использует этот же аккаунт.");
  const response = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error("Не удалось подтвердить Google-аккаунт для Диска");
  const identity = await response.json() as { sub?: string };
  if (!identity.sub || identity.sub !== providerUid) throw new Error("Аккаунт Google Диска не совпадает с аккаунтом синхронизации. Данные не загружены.");
}

export class DriveAuthorization {
  private readonly requestToken?: DriveTokenRequester;

  constructor(requestToken?: DriveTokenRequester) {
    this.requestToken = requestToken;
  }

  async getAccess(user: User, allowInteraction: boolean): Promise<DriveAccess> {
    if (!user.providerData.some((provider) => provider.providerId === "google.com")) {
      throw new Error("Для резервных копий войдите в приложение через Google.");
    }
    if (currentAccess?.uid === user.uid && currentAccess.expiresAt > Date.now() + 60_000) return currentAccess;
    clearToken();
    const response = this.requestToken
      ? await this.requestToken(allowInteraction)
      : Capacitor.isNativePlatform() ? await requestNativeToken(allowInteraction) : await requestWebToken(allowInteraction);
    await assertSameGoogleAccount(response.token, user);
    currentAccess = { token: response.token, uid: user.uid, expiresAt: response.expiresAt };
    return currentAccess;
  }

  clear(): void { clearToken(); }
}
