export const BACKUP_FOLDER_NAME = import.meta.env.MODE === "android-backup-test"
  ? "Сегодня — тестовые резервные копии Android"
  : "Сегодня — резервные копии";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

export type DriveAccess = { token: string; uid: string; expiresAt: number };
export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  trashed?: boolean;
  parents?: string[];
  appProperties?: Record<string, string>;
};

export class DriveApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.name = "DriveApiError"; this.status = status; this.code = code; }
}

type TokenProvider = (interactionAllowed: boolean) => Promise<DriveAccess>;
type Fetcher = typeof fetch;

function escapeQuery(value: string): string { return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'"); }

export class GoogleDriveApi {
  private readonly access: TokenProvider;
  private readonly fetcher: Fetcher;
  private readonly invalidate: () => void;
  constructor(access: TokenProvider, fetcher?: Fetcher, invalidate: () => void = () => undefined) {
    this.access = access;
    // Keep the browser global as the receiver. Calling a detached native fetch
    // implementation through this.fetcher(url) can throw "Illegal invocation".
    this.fetcher = fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.invalidate = invalidate;
  }

  private async request(url: string, init: RequestInit = {}, allowInteraction = false, maxAttempts = 3): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const grant = await this.access(allowInteraction && attempt === 0);
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${grant.token}`);
      try {
        const response = await this.fetcher(url, { ...init, headers });
        if (response.ok) return response;
        const error = await response.clone().json().catch(() => null) as { error?: { code?: number; status?: string; message?: string; errors?: Array<{ reason?: string }> } } | null;
        const code = error?.error?.errors?.[0]?.reason || error?.error?.status || `http-${response.status}`;
        if (response.status === 401 && attempt < maxAttempts - 1) { this.invalidate(); lastError = new DriveApiError(401, code, "Разрешение Google Диска истекло"); continue; }
        if ((response.status === 429 || response.status >= 500) && attempt < maxAttempts - 1) {
          lastError = new DriveApiError(response.status, code, "Google Диск временно недоступен");
          await new Promise((resolve) => setTimeout(resolve, 350 * (2 ** attempt) + Math.floor(Math.random() * 180)));
          continue;
        }
        const message = code === "storageQuotaExceeded" ? "В Google Диске закончилось свободное место" :
          response.status === 403 ? "Google Диск отклонил запрос. Проверьте разрешение и доступность Drive API" :
          response.status === 404 ? "Резервная копия не найдена" : "Не удалось выполнить запрос к Google Диску";
        throw new DriveApiError(response.status, code, message);
      } catch (error) {
        if (error instanceof DriveApiError) throw error;
        lastError = error;
        if (attempt < maxAttempts - 1) await new Promise((resolve) => setTimeout(resolve, 350 * (2 ** attempt)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Google Диск недоступен. Проверьте подключение к интернету.");
  }

  async ensureBackupFolder(existingId?: string, allowInteraction = false): Promise<DriveFile> {
    if (existingId) {
      try {
        const url = new URL(`${DRIVE_API}/${encodeURIComponent(existingId)}`);
        url.searchParams.set("fields", "id,name,mimeType,trashed,parents,appProperties");
        const folder = await (await this.request(url.toString(), {}, allowInteraction)).json() as DriveFile;
        if (folder.mimeType === "application/vnd.google-apps.folder" && folder.name === BACKUP_FOLDER_NAME && folder.appProperties?.segodnyaBackupFolder === "1" && !folder.trashed) return folder;
      } catch { /* Locate or recreate the app-owned folder below. */ }
    }
    const query = `name = '${escapeQuery(BACKUP_FOLDER_NAME)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='segodnyaBackupFolder' and value='1' }`;
    const search = new URL(DRIVE_API); search.searchParams.set("q", query); search.searchParams.set("pageSize", "100"); search.searchParams.set("fields", "files(id,name,mimeType,trashed,parents,appProperties)");
    const found = await (await this.request(search.toString(), {}, allowInteraction)).json() as { files?: DriveFile[] };
    const folder = found.files?.find((item) => item.name === BACKUP_FOLDER_NAME && item.mimeType === "application/vnd.google-apps.folder" && item.appProperties?.segodnyaBackupFolder === "1" && !item.trashed);
    if (folder) return folder;
    const created = await this.request(DRIVE_API, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: BACKUP_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder", appProperties: { segodnyaBackupFolder: "1" } }),
    }, allowInteraction, 1);
    return await created.json() as DriveFile;
  }

  async listArchives(folderId: string, allowInteraction = false): Promise<DriveFile[]> {
    const query = `'${escapeQuery(folderId)}' in parents and trashed = false and appProperties has { key='segodnyaBackup' and value='1' }`;
    const url = new URL(DRIVE_API); url.searchParams.set("q", query); url.searchParams.set("pageSize", "1000");
    url.searchParams.set("orderBy", "createdTime desc"); url.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,size,createdTime,parents,appProperties,trashed)");
    const result: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      if (pageToken) url.searchParams.set("pageToken", pageToken); else url.searchParams.delete("pageToken");
      const page = await (await this.request(url.toString(), {}, allowInteraction)).json() as { files?: DriveFile[]; nextPageToken?: string };
      result.push(...(page.files || [])); pageToken = page.nextPageToken;
    } while (pageToken && result.length < 5000);
    return result;
  }

  async reserveArchiveId(): Promise<string> {
    const data = await (await this.request(`${DRIVE_API}/generateIds?count=1&space=drive`)).json() as { ids?: string[] };
    if (!data.ids?.[0]) throw new Error("Google Диск не выдал идентификатор копии.");
    return data.ids[0];
  }

  async findArchiveById(id: string): Promise<DriveFile | null> {
    const url = new URL(`${DRIVE_API}/${encodeURIComponent(id)}`);
    url.searchParams.set("fields", "id,name,mimeType,size,createdTime,parents,appProperties,trashed");
    try {
      return await (await this.request(url.toString())).json() as DriveFile;
    } catch (error) {
      if (error instanceof DriveApiError && error.status === 404) return null;
      throw error;
    }
  }

  async uploadArchive(folderId: string, filename: string, json: string, metadata: Record<string, string>, allowInteraction = false, id?: string): Promise<DriveFile> {
    const boundary = `segodnya_${crypto.randomUUID().replaceAll("-", "")}`;
    const fileMetadata = { ...(id ? { id } : {}), name: filename, mimeType: "application/json", parents: [folderId], appProperties: { segodnyaBackup: "1", ...metadata, ...(id ? { operationId: id } : {}) } };
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(fileMetadata)}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n--${boundary}--`;
    const url = new URL(DRIVE_UPLOAD); url.searchParams.set("uploadType", "multipart"); url.searchParams.set("fields", "id,name,mimeType,size,createdTime,parents,appProperties,trashed");
    const response = await this.request(url.toString(), { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body }, allowInteraction, 1);
    return await response.json() as DriveFile;
  }

  async downloadArchive(fileId: string, allowInteraction = false): Promise<string> {
    const url = new URL(`${DRIVE_API}/${encodeURIComponent(fileId)}`); url.searchParams.set("alt", "media");
    return await (await this.request(url.toString(), {}, allowInteraction)).text();
  }

  async markArchiveVerified(fileId: string): Promise<DriveFile> {
    const url = new URL(`${DRIVE_API}/${encodeURIComponent(fileId)}`); url.searchParams.set("fields", "id,appProperties");
    const file = await (await this.request(url.toString())).json() as DriveFile;
    const appProperties = { ...(file.appProperties || {}), verified: "true" };
    const updateUrl = new URL(`${DRIVE_API}/${encodeURIComponent(fileId)}`);
    // Drive v3 returns a default partial File resource for PATCH unless fields
    // is requested. Ask for the marker so callers can verify the server result.
    updateUrl.searchParams.set("fields", "id,appProperties");
    const updated = await this.request(updateUrl.toString(), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appProperties }),
    });
    return await updated.json() as DriveFile;
  }

  async deleteArchive(fileId: string): Promise<void> {
    const response = await this.request(`${DRIVE_API}/${encodeURIComponent(fileId)}`, { method: "DELETE" });
    if (response.status !== 204 && response.status !== 200) throw new Error("Не удалось удалить старую копию");
  }
}
