import { Capacitor, registerPlugin } from "@capacitor/core";
import type { User } from "firebase/auth";
import { canonicalJson, createVerifiedBackup, inspectBackup, sha256Hex, type BackupCounts, type BackupPayload } from "./backupFormat";
import { DriveAuthorization, DriveConsentRequired } from "./driveAuth";
import { DriveApiError, GoogleDriveApi, type DriveFile } from "./driveApi";
import { canCreateAutomaticBackup, decideRetention, MAX_DAILY_BACKUP_ATTEMPTS, type BackupRecord } from "./retention";
import { invalidateBackupTestSnapshot } from "../organizer/backupTestFence";

export type CloudBackupSnapshot = {
  tasks: unknown[];
  tombstones: Record<string, unknown>;
  theme: "light" | "dark";
  organizer: unknown;
  notificationEnabled: boolean;
  stateRevision: number;
  organizerRevision: number;
  version: string;
};

export type BackupState = {
  userUid: string | null;
  connected: boolean;
  automatic: boolean;
  busy: boolean;
  lastVerifiedAt: string | null;
  error: string;
  retentionPaused: boolean;
  copies: Array<{ id: string; name: string; createdAt: string; counts?: BackupCounts; verified?: boolean }>;
  exactRestoreAvailable: false;
  automaticStatus: "ready" | "offline" | "retry" | "consent" | "error";
};

type Preferences = {
  connected: boolean;
  automatic: boolean;
  folderId?: string;
  lastVerifiedAt?: string;
  lastVerifiedHash?: string;
  dailyAttempts?: { day: string; count: number };
  retentionPaused?: boolean;
};

type PendingUpload = {
  id: string;
  folderId: string;
  filename: string;
  json: string;
  properties: Record<string, string>;
};

type SnapshotReader = (user: User) => Promise<CloudBackupSnapshot>;
type UserReader = () => User | null;

const PREF_KEY = "segodnya_drive_backup_v1";

function prefKey(uid: string): string { return `${PREF_KEY}:account:${encodeURIComponent(uid)}`; }
function readPreferences(uid: string): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(prefKey(uid)) || "null") as Preferences | null;
    if (value && typeof value === "object") return { connected: value.connected === true, automatic: value.automatic === true, ...(typeof value.folderId === "string" ? { folderId: value.folderId } : {}), ...(typeof value.lastVerifiedAt === "string" ? { lastVerifiedAt: value.lastVerifiedAt } : {}), ...(typeof value.lastVerifiedHash === "string" ? { lastVerifiedHash: value.lastVerifiedHash } : {}), ...(value.dailyAttempts && typeof value.dailyAttempts.day === "string" && Number.isSafeInteger(value.dailyAttempts.count) && value.dailyAttempts.count >= 0 ? { dailyAttempts: { day: value.dailyAttempts.day, count: value.dailyAttempts.count } } : {}), ...(value.retentionPaused === true ? { retentionPaused: true } : {}) };
  } catch { /* Invalid local preference is ignored; backup data is not stored here. */ }
  return { connected: false, automatic: false };
}
function countFromAppProperties(file: DriveFile): BackupCounts | null {
  const values = file.appProperties;
  if (!values || values.segodnyaBackup !== "1") return null;
  const keys: Array<keyof BackupCounts> = ["tasks", "taskSteps", "taskSubsteps", "taskTombstones", "organizerEntities", "categories", "assignments", "notes", "reminders", "occurrences", "calendarEvents"];
  const counts = {} as BackupCounts;
  for (const key of keys) {
    const raw = values[`count_${key}`];
    if (!raw || !/^\d+$/.test(raw)) return null;
    counts[key] = Number(raw);
  }
  return counts;
}
function toBackupRecord(file: DriveFile): BackupRecord | null {
  const counts = countFromAppProperties(file);
  const sha256 = file.appProperties?.sha256;
  const createdAt = file.appProperties?.backupCreatedAt || file.createdTime;
  if (!counts || !sha256 || !createdAt || !file.appProperties?.backupId || file.appProperties.verified !== "true") return null;
  return { id: file.id, createdAt, counts, sha256, verified: true };
}
export function backupContentHash(payload: BackupPayload): Promise<string> {
  return sha256Hex(canonicalJson({
    state: { ...payload.state, tasks: payload.state.tasks.map(({ deletedFields, ...task }) =>
      deletedFields && Object.keys(deletedFields).length ? { ...task, deletedFields } : task) },
    organizer: payload.organizer,
    notificationSettings: payload.notificationSettings,
  }));
}

async function matchesRecordedContent(payload: BackupPayload, recorded: string): Promise<boolean> {
  if (await backupContentHash(payload) === recorded) return true;
  // The pending journal from earlier versions records the unnormalized key.
  return await sha256Hex(canonicalJson({
    state: payload.state,
    organizer: payload.organizer,
    notificationSettings: payload.notificationSettings,
  })) === recorded;
}
function safeError(error: unknown): string {
  if (error instanceof DriveApiError) {
    if (error.code === "storageQuotaExceeded") return "На Google Диске недостаточно места для новой копии.";
    if (error.status === 401) return "Требуется переподключить Google Диск.";
    if (error.status === 429 || error.status >= 500) return "Не удалось сохранить копию. Повторим попытку.";
    return error.message;
  }
  if (error instanceof Error) return error.message.slice(0, 240);
  return "Не удалось создать резервную копию. Проверьте интернет и доступ к Google Диску.";
}

const AndroidBackupOperation = registerPlugin<{
  tryAcquire(): Promise<{ lease?: string }>;
  release(options: { lease: string }): Promise<void>;
  confirmAttempt(options: { lease: string; uid: string; id: string; contentHash: string }): Promise<void>;
  rotationFile(options: { lease: string; uid: string; contentHash: string }): Promise<{ id: string }>;
  reserveAttempt(options: { lease: string; uid: string; id: string; contentHash: string }): Promise<{ allowed: boolean }>;
  request(options: { lease: string; url: string; method: string; authorization: string; contentType?: string; body?: string }): Promise<{ status: number; body: string }>;
}>("BackupOperation");

type ReserveAttempt = ((uid: string, id: string, contentHash: string, verified: boolean) => Promise<boolean>) & {
  rotationFile(uid: string, contentHash: string): Promise<string>;
};

async function withBackupOperation<T>(operation: (fetcher?: typeof fetch, reserveAttempt?: ReserveAttempt) => Promise<T>): Promise<T> {
  if (Capacitor.getPlatform() !== "android" || !Capacitor.isPluginAvailable("BackupOperation")) {
    if (navigator.locks) return navigator.locks.request("segodnya-drive-backup", () => operation());
    return operation();
  }
  const { lease } = await AndroidBackupOperation.tryAcquire();
  if (!lease) throw new Error("Резервное копирование уже выполняется. Повторите попытку позже.");
  const fetcher: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    if (init?.body != null && typeof init.body !== "string") throw new Error("Неподдерживаемый формат архива.");
    const result = await AndroidBackupOperation.request({
      lease, url: String(url), method: init?.method ?? "GET", authorization: headers.get("Authorization") ?? "",
      contentType: headers.get("Content-Type") ?? undefined, body: init?.body ?? undefined,
    });
    return new Response([204, 205, 304].includes(result.status) ? null : result.body, { status: result.status });
  };
  try {
    return await operation(fetcher, Object.assign(async (uid: string, id: string, contentHash: string, verified: boolean) => {
      const key = { lease, uid, id, contentHash };
      if (!verified) return (await AndroidBackupOperation.reserveAttempt(key)).allowed;
      await AndroidBackupOperation.confirmAttempt(key);
      return true;
    }, { rotationFile: async (uid: string, contentHash: string) => (await AndroidBackupOperation.rotationFile({ lease, uid, contentHash })).id }));
  }
  finally { await AndroidBackupOperation.release({ lease }); }
}

export class DriveBackupService extends EventTarget {
  private userUid: string | null = null;
  private readonly getUser: UserReader;
  private readonly readSnapshot: SnapshotReader;
  private readonly auth: DriveAuthorization;
  private readonly api: GoogleDriveApi;
  private prefs: Preferences = { connected: false, automatic: false };
  private busy = false;
  private accountGeneration = 0;
  private error = "";
  private automaticStatus: BackupState["automaticStatus"] = "ready";
  private retryCount = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  cancelPendingRetry(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.retryCount = 0;
    this.automaticStatus = "ready";
  }
  private copies: BackupState["copies"] = [];

  constructor(getUser: UserReader, readSnapshot: SnapshotReader, authorization = new DriveAuthorization()) {
    super();
    this.getUser = getUser; this.readSnapshot = readSnapshot; this.auth = authorization;
    this.api = new GoogleDriveApi((interactive) => {
      const user = this.getUser();
      if (!user || user.uid !== this.userUid) throw new Error("Войдите в нужный Google-аккаунт приложения.");
      return this.auth.getAccess(user, interactive);
    }, undefined, () => this.auth.clear());
  }

  get state(): BackupState {
    return { userUid: this.userUid, connected: this.prefs.connected, automatic: this.prefs.automatic, busy: this.busy,
      automaticStatus: this.automaticStatus, lastVerifiedAt: this.prefs.lastVerifiedAt || null, error: this.error, retentionPaused: this.prefs.retentionPaused === true, copies: [...this.copies], exactRestoreAvailable: false };
  }
  private emit(): void { this.dispatchEvent(new CustomEvent("change", { detail: this.state })); }
  private savePreferences(): void {
    if (!this.userUid) return;
    localStorage.setItem(prefKey(this.userUid), JSON.stringify(this.prefs));
    window.dispatchEvent(new Event("segodnya-backup-preferences"));
    this.emit();
  }

  async setUser(user: User | null): Promise<void> {
    const uid = user?.uid || null;
    if (uid === this.userUid) return;
    this.cancelPendingRetry(); this.accountGeneration++; this.auth.clear(); this.userUid = uid; this.error = ""; this.copies = [];
    this.prefs = uid ? readPreferences(uid) : { connected: false, automatic: false };
    this.emit();
    if (user && this.prefs.connected) void this.maybeBackup("startup");
  }

  async connectDrive(): Promise<void> {
    const user = this.getUser();
    if (!user || user.uid !== this.userUid) throw new Error("Сначала войдите в приложение через Google.");
    if (this.busy) return;
    this.busy = true; this.error = ""; this.emit();
    try {
      await this.auth.getAccess(user, true);
      this.prefs = { ...this.prefs, connected: true, automatic: true };
      this.savePreferences();
      await withBackupOperation((fetcher, reserve) => this.createVerifiedCopy(true, fetcher, reserve));
    } catch (error) { this.error = safeError(error); throw error; }
    finally { this.busy = false; this.emit(); }
  }

  async disconnectDrive(): Promise<void> {
    if (!this.userUid) return;
    invalidateBackupTestSnapshot();
    this.cancelPendingRetry(); this.accountGeneration++; this.auth.clear(); this.prefs = { connected: false, automatic: false };
    this.copies = []; this.error = ""; this.savePreferences();
  }

  async reconnectDrive(): Promise<void> {
    const user = this.getUser();
    if (!user || user.uid !== this.userUid || !this.prefs.connected) throw new Error("Подключите Google Диск заново из этого аккаунта приложения.");
    if (this.busy) return;
    this.busy = true; this.error = ""; this.emit();
    this.auth.clear();
    try {
      await this.auth.getAccess(user, true);
      this.cancelPendingRetry();
      await this.refreshHistory();
    } catch (error) { this.error = safeError(error); throw error; }
    finally { this.busy = false; this.emit(); }
    if (!this.error) await this.maybeBackup("resume");
  }

  async setAutomatic(enabled: boolean): Promise<void> {
    if (!this.userUid || !this.prefs.connected) throw new Error("Сначала подключите Google Диск.");
    if (!enabled) { this.cancelPendingRetry(); invalidateBackupTestSnapshot(); }
    this.prefs.automatic = enabled; this.savePreferences();
    if (enabled) await this.maybeBackup("settings-enabled");
  }

  async createNow(): Promise<void> {
    if (!this.userUid || !this.prefs.connected) throw new Error("Сначала подключите Google Диск.");
    if (this.busy) return;
    this.busy = true; this.error = ""; this.emit();
    try { await withBackupOperation((fetcher, reserve) => this.createVerifiedCopy(true, fetcher, reserve)); }
    catch (error) { this.error = safeError(error); throw error; }
    finally { this.busy = false; this.emit(); }
  }

  async maybeBackup(trigger: "startup" | "resume" | "sync" | "online" | "settings-enabled"): Promise<void> {
    if (this.busy || !this.userUid || !this.prefs.connected || !this.prefs.automatic) return;
    if (this.retryTimer !== undefined && trigger !== "online") return;
    if (trigger === "online") this.cancelPendingRetry();
    const user = this.getUser();
    if (!user || user.uid !== this.userUid) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.automaticStatus = "offline";
      this.error = "Нет подключения. Повторим резервирование автоматически, когда появится интернет.";
      this.emit();
      return;
    }
    this.busy = true; this.error = ""; this.emit();
    const generation = this.accountGeneration;
    try {
      await withBackupOperation((fetcher, reserve) => this.createVerifiedCopy(false, fetcher, reserve));
      if (this.accountGeneration === generation) this.cancelPendingRetry();
    } catch (error) {
      if (this.accountGeneration === generation) {
        this.error = safeError(error);
        const consent = error instanceof DriveConsentRequired || (error instanceof DriveApiError && error.status === 401);
        const transient = error instanceof TypeError || (error instanceof DriveApiError && (error.status === 429 || error.status >= 500));
        this.automaticStatus = consent ? "consent" : "error";
        if (transient && this.retryCount < 5) {
          this.automaticStatus = "retry";
          const delay = Math.min(15 * 60_000, 30_000 * 2 ** this.retryCount++);
          this.retryTimer = setTimeout(() => {
            this.retryTimer = undefined;
            if (this.accountGeneration === generation) void this.maybeBackup("resume");
          }, delay);
        }
      }
    }
    finally { this.busy = false; this.emit(); }
  }

  async refreshHistory(): Promise<void> {
    if (!this.userUid || !this.prefs.connected) return;
    try {
      const folder = await this.api.ensureBackupFolder(this.prefs.folderId, false);
      this.prefs.folderId = folder.id; this.savePreferences();
      const files = await this.api.listArchives(folder.id);
      this.setHistory(files);
      const latestVerified = this.copies.find((copy) => copy.verified);
      if (latestVerified && (!this.prefs.lastVerifiedAt || latestVerified.createdAt > this.prefs.lastVerifiedAt)) {
        this.prefs.lastVerifiedAt = latestVerified.createdAt;
        this.prefs.lastVerifiedHash = files.find((file) => file.id === latestVerified.id)?.appProperties?.sha256;
        this.savePreferences();
      }
      this.error = "";
    } catch (error) { this.error = safeError(error); }
    this.emit();
  }

  async downloadAndVerify(fileId: string): Promise<{ payload: BackupPayload; counts: BackupCounts; integrity: "verified" | "legacy-unhashed"; warnings: string[] }> {
    if (!this.userUid || !this.prefs.connected) throw new Error("Подключите Google Диск.");
    const uid = this.userUid;
    const folder = await this.api.ensureBackupFolder(this.prefs.folderId);
    const listed = await this.api.listArchives(folder.id);
    if (uid !== this.userUid) throw new Error("Аккаунт приложения изменился.");
    const metadata = listed.find((item) => item.id === fileId)?.appProperties;
    if (!metadata) {
      this.setHistory(listed);
      throw new Error("Копия больше недоступна. История обновлена.");
    }
    const json = await this.api.downloadArchive(fileId);
    const verified = await inspectBackup(json);
    if (uid !== this.userUid) throw new Error("Аккаунт приложения изменился.");
    if (metadata?.verified !== "true" || !metadata.sha256 || metadata.sha256 !== verified.payload.integrity?.sha256) throw new Error("Контрольная сумма файла на Google Диске не совпадает.");
    return verified;
  }

  async resumeRetentionAfterReview(): Promise<void> {
    if (!this.userUid || !this.prefs.connected || !this.prefs.retentionPaused) return;
    if (this.busy) return;
    this.busy = true; this.error = ""; this.emit();
    try { await withBackupOperation(async (fetcher) => {
      const { api, checkAccount } = this.scopedDrive(fetcher);
      const folder = await api.ensureBackupFolder(this.prefs.folderId, false);
      const files = await api.listArchives(folder.id);
      const verified: BackupRecord[] = [];
      for (const file of files) {
        const expected = toBackupRecord(file);
        if (!expected) throw new Error("В истории есть непроверенная копия. Очистка оставлена выключенной.");
        const content = await api.downloadArchive(file.id);
        const checked = await inspectBackup(content);
        if (checked.integrity !== "verified" || checked.payload.integrity?.sha256 !== file.appProperties?.sha256) throw new Error("Одна из старых копий не прошла проверку. Очистка оставлена выключенной.");
        verified.push(expected);
      }
      const current = verified[0]?.counts;
      if (current && !await this.applyRetention(files, current, true, api, checkAccount)) throw new Error("Очистка не выполнена: часть архива не прошла проверку, копии оставлены без изменений.");
      else this.setHistory(files);
      checkAccount();
      this.prefs.retentionPaused = false; this.savePreferences();
    }); } catch (reason) { this.error = safeError(reason); }
    finally { this.busy = false; this.emit(); }
  }

  private scopedDrive(fetcher?: typeof fetch) {
    const user = this.getUser();
    if (!user || user.uid !== this.userUid) throw new Error("Аккаунт приложения изменился. Повторите подключение Диска.");
    const generation = this.accountGeneration;
    const checkAccount = () => {
      if (generation !== this.accountGeneration || this.userUid !== user.uid || this.getUser()?.uid !== user.uid) {
        throw new Error("Аккаунт приложения изменился. Резервное копирование остановлено.");
      }
    };
    const api = new GoogleDriveApi(async interactive => {
      checkAccount();
      const access = await this.auth.getAccess(user, interactive);
      checkAccount();
      if (access.uid !== user.uid) throw new Error("Аккаунт Google Диска изменился.");
      return access;
    }, fetcher, () => { checkAccount(); this.auth.clear(); });
    return { api, checkAccount, user };
  }

  private async createVerifiedCopy(allowInteraction: boolean, fetcher?: typeof fetch, reserveAttempt?: ReserveAttempt): Promise<void> {
    const { api, checkAccount, user } = this.scopedDrive(fetcher);
    const reserve = async (id: string, contentHash: string, verified: boolean) => {
      checkAccount();
      if (reserveAttempt && !await reserveAttempt(user.uid, id, contentHash, verified)) {
        throw new Error("На сегодня достигнут лимит восьми попыток. Следующая автоматическая проверка будет завтра.");
      }
      checkAccount();
    };
    const folder = await api.ensureBackupFolder(this.prefs.folderId, allowInteraction);
    checkAccount();
    this.prefs.folderId = folder.id; this.savePreferences();
    const snapshot = await this.readSnapshot(user);
    checkAccount();
    const archive = await createVerifiedBackup({ version: snapshot.version, tasks: snapshot.tasks, tombstones: snapshot.tombstones,
      theme: snapshot.theme, organizer: snapshot.organizer, notificationEnabled: snapshot.notificationEnabled,
      stateRevision: snapshot.stateRevision, organizerRevision: snapshot.organizerRevision });
    let existing = await api.listArchives(folder.id);
    const contentHash = await backupContentHash(archive.payload);
    checkAccount();
    const rotatingId = await reserveAttempt?.rotationFile(user.uid, contentHash);
    if (rotatingId) {
      const rotated = await api.findArchiveById(rotatingId);
      checkAccount();
      if (!rotated) existing = existing.filter(file => file.id !== rotatingId);
    }
    const records = existing.map(toBackupRecord);
    const verifiedRecords = records.filter((record): record is BackupRecord => record !== null);
    const journalKey = `${prefKey(user.uid)}:pending-upload`;
    const deferredKey = (hash: string) => `${journalKey}:${hash}`;
    for (const key of [journalKey, deferredKey(contentHash)]) {
      const journal = localStorage.getItem(key);
      if (!journal) continue;
      const pending = JSON.parse(journal) as PendingUpload;
      const prior = existing.find(file => file.appProperties?.verified === "true" &&
        file.appProperties.contentHash === pending.properties.contentHash);
      if (prior) {
        const copy = await inspectBackup(await api.downloadArchive(prior.id));
        if (copy.integrity !== "verified" || copy.payload.integrity?.sha256 !== prior.appProperties?.sha256 ||
          !await matchesRecordedContent(copy.payload, pending.properties.contentHash)) {
          throw new Error("Не удалось подтвердить ранее загруженную копию.");
        }
        checkAccount();
        await reserve(prior.id, pending.properties.contentHash, true);
        localStorage.removeItem(key);
        localStorage.removeItem(deferredKey(pending.properties.contentHash));
        this.prefs.lastVerifiedAt = prior.appProperties?.backupCreatedAt || prior.createdTime || this.prefs.lastVerifiedAt;
        this.prefs.lastVerifiedHash = prior.appProperties?.sha256;
        this.savePreferences();
        this.setHistory(existing);
        return;
      }
      const pendingArchive = await inspectBackup(pending.json);
      const current = await backupContentHash(pendingArchive.payload) === contentHash;
      // A missing operation for older contents must not block a fresh snapshot.
      // Keep its allocated ID so the same contents can still be reconciled or
      // retried without a duplicate if the user ever returns to that state.
      const existingUpload = current ? undefined : await api.findArchiveById(pending.id);
      checkAccount();
      if (existingUpload === null) {
        localStorage.setItem(deferredKey(pending.properties.contentHash), journal);
        localStorage.removeItem(key);
        continue;
      }
      await this.finishUpload(api, pending, reserve, checkAccount, current, allowInteraction, existingUpload);
      checkAccount();
      localStorage.removeItem(key);
      localStorage.removeItem(deferredKey(pending.properties.contentHash));
      const history = await api.listArchives(folder.id);
      checkAccount();
      this.setHistory(history);
      return;
    }
    if (records.some((record) => record === null) && !this.prefs.retentionPaused) {
      this.prefs.retentionPaused = true;
      this.error = "В истории есть непроверенный архив. Новая копия будет сохранена, автоматическая очистка старых файлов остановлена.";
      this.savePreferences();
    }
    if (!this.prefs.retentionPaused && verifiedRecords.length) {
      const safety = decideRetention(verifiedRecords, archive.counts);
      if (safety.reason === "suspicious-data-drop") {
        this.prefs.retentionPaused = true;
        this.error = "В снимке резко уменьшилось число записей. Новая копия сохранена, старые копии не удаляются. Проверьте данные и историю.";
        this.savePreferences();
      }
    }
    const attempt = this.prefs.dailyAttempts?.day === new Date().toISOString().slice(0, 10) ? this.prefs.dailyAttempts.count : 0;
    const latest = [...verifiedRecords].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (latest) {
      const metadata = existing.find((file) => file.id === latest.id)?.appProperties;
      const previousContentHash = metadata?.contentHash ??
        await backupContentHash((await this.downloadAndVerify(latest.id)).payload);
      checkAccount();
      if (previousContentHash === contentHash) {
        if (!this.prefs.lastVerifiedAt || latest.createdAt > this.prefs.lastVerifiedAt) {
          this.prefs.lastVerifiedAt = latest.createdAt;
          this.prefs.lastVerifiedHash = latest.sha256;
          this.savePreferences();
        }
        this.setHistory(existing);
        if (metadata?.backgroundWorker === "1" && !this.prefs.retentionPaused) {
          await this.applyRetention(existing, archive.counts, false, api, checkAccount);
        }
        return;
      }
    }
    if (attempt >= MAX_DAILY_BACKUP_ATTEMPTS) throw new Error("На сегодня достигнут лимит восьми попыток. Следующая автоматическая проверка будет завтра.");
    if (!allowInteraction && verifiedRecords.length) {
      const allowed = canCreateAutomaticBackup(verifiedRecords, archive.sha256, new Date(), MAX_DAILY_BACKUP_ATTEMPTS - 1);
      if (!allowed.allowed) {
        if (allowed.reason === "extra-attempts-exhausted") this.error = "На сегодня создано достаточно копий. Новая попытка будет завтра.";
        this.setHistory(existing); return;
      }
    }
    const now = new Date();
    const filename = `Segodnya-${now.toISOString().replace(/[:.]/g, "-")}-${archive.payload.backup!.id}.json`;
    const properties: Record<string, string> = {
      backupId: archive.payload.backup!.id,
      backupCreatedAt: archive.payload.backup!.createdAt,
      sha256: archive.sha256,
      fileSha256: await sha256Hex(archive.json),
      contentHash,
      version: snapshot.version,
      verified: "pending",
      ...Object.fromEntries(Object.entries(archive.counts).map(([key, value]) => [`count_${key}`, String(value)])),
    };
    checkAccount();
    const id = await api.reserveArchiveId();
    checkAccount();
    this.prefs.dailyAttempts = { day: now.toISOString().slice(0, 10), count: attempt + 1 };
    this.savePreferences();
    const pending: PendingUpload = { id, folderId: folder.id, filename, json: archive.json, properties };
    localStorage.setItem(journalKey, JSON.stringify(pending));
    const verifiedFile = await this.finishUpload(api, pending, reserve, checkAccount, true, allowInteraction);
    checkAccount();
    localStorage.removeItem(journalKey);
    const currentFiles = [...existing.filter((item) => item.id !== id), verifiedFile];
    this.setHistory(currentFiles);
    if (!this.prefs.retentionPaused) await this.applyRetention(currentFiles, archive.counts, false, api, checkAccount);
  }

  private async finishUpload(api: GoogleDriveApi, pending: PendingUpload, reserve: (id: string, contentHash: string, verified: boolean) => Promise<void>, checkAccount: () => void, canUpload: boolean, allowInteraction: boolean, existingUpload?: DriveFile): Promise<DriveFile> {
    const { id, folderId, filename, json, properties } = pending;
    let file = existingUpload ?? await api.findArchiveById(id);
    if (!file) {
      if (!canUpload) throw new Error("Google Диск ещё не подтвердил прежнюю загрузку. Проверка повторится позже.");
      const staged = await inspectBackup(json);
      if (staged.integrity !== "verified" || staged.payload.integrity?.sha256 !== properties.sha256
        || !await matchesRecordedContent(staged.payload, properties.contentHash)) {
        throw new Error("Локальный журнал загрузки повреждён. Копия не отправлена.");
      }
      checkAccount();
      await reserve(id, properties.contentHash, false);
      try {
        file = await api.uploadArchive(folderId, filename, json, properties, allowInteraction, id);
      } catch (error) {
        if (!(error instanceof DriveApiError) || error.status !== 409) throw error;
        file = await api.findArchiveById(id);
        if (!file) throw new Error("Google Диск ещё не подтвердил прежнюю загрузку. Проверка повторится позже.");
      }
    }
    if (file.id !== id || file.trashed || !file.parents?.includes(folderId) || file.appProperties?.operationId !== id
      || file.appProperties.sha256 !== properties.sha256) throw new Error("Не удалось подтвердить принадлежность копии операции.");
    const downloaded = await api.downloadArchive(id);
    const roundTrip = await inspectBackup(downloaded);
    if (roundTrip.integrity !== "verified" || roundTrip.payload.integrity?.sha256 !== properties.sha256 || downloaded !== json) {
      throw new Error("Проверка повторного чтения не совпала. Копия не отмечена как успешная.");
    }
    const marked = await api.markArchiveVerified(id);
    if (marked.appProperties?.verified !== "true" || marked.appProperties.sha256 !== properties.sha256) {
      throw new Error("Архив проверен, но Drive не подтвердил его статус. Повторите проверку.");
    }
    checkAccount();
    await reserve(id, properties.contentHash, true);
    this.prefs.lastVerifiedAt = properties.backupCreatedAt;
    this.prefs.lastVerifiedHash = properties.sha256;
    this.savePreferences();
    return { ...file, ...marked, appProperties: { ...file.appProperties, ...marked.appProperties } };
  }

  private setHistory(files: DriveFile[]): void {
    this.copies = files.map((file) => {
      const counts = countFromAppProperties(file);
      return { id: file.id, name: file.name, createdAt: file.appProperties?.backupCreatedAt || file.createdTime || "", verified: file.appProperties?.verified === "true", ...(counts ? { counts } : {}) };
    }).filter((file) => !!file.createdAt).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    this.emit();
  }

  private async applyRetention(files: DriveFile[], current: BackupCounts, filesAlreadyVerified = false, api = this.api, checkAccount = () => {}): Promise<boolean> {
    const records = files.map(toBackupRecord);
    if (records.some((record) => !record)) return false;
    const decision = decideRetention(records as BackupRecord[], current);
    if (!decision.cleanupAllowed) return false;
    if (!filesAlreadyVerified) for (const id of decision.deleteIds) {
      const file = files.find((candidate) => candidate.id === id);
      if (!file?.appProperties?.sha256) return false;
      const content = await api.downloadArchive(id);
      const archived = await inspectBackup(content);
      if (archived.integrity !== "verified" || archived.payload.integrity?.sha256 !== file.appProperties.sha256) return false;
    }
    for (const id of decision.deleteIds) await api.deleteArchive(id);
    checkAccount();
    if (decision.deleteIds.length) this.setHistory(files.filter((file) => !decision.deleteIds.includes(file.id)));
    return true;
  }
}
