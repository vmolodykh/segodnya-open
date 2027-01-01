import { invalidateBackupTestSnapshot } from "./backupTestFence";
import { onValue, ref, runTransaction, set, type Database } from "firebase/database";

const STORAGE_KEY = "segodnya_notifications_enabled";
const ACCOUNT_PATH = (uid: string) => `segodnya/v2/users/${uid}/notificationSettings/allEnabled`;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export class NotificationControl extends EventTarget {
  private uid: string | null = null;
  private database: Database | null = null;
  private unsubscribe: (() => void) | null = null;
  private generation = 0;
  private enabledValue = true;
  private readyValue = false;
  private readonly storage: StorageLike;

  constructor(storage: StorageLike = localStorage) { super(); this.storage = storage; }

  get enabled(): boolean { return this.enabledValue; }
  get ready(): boolean { return this.readyValue; }
  get accountUid(): string | null { return this.uid; }

  private key(uid: string | null): string { return `${STORAGE_KEY}:${uid ? `account:${encodeURIComponent(uid)}` : "guest"}`; }
  private read(uid: string | null): { found: boolean; value: boolean } {
    const raw = this.storage.getItem(this.key(uid));
    return { found: raw === "true" || raw === "false", value: raw !== "false" };
  }
  private apply(value: boolean): void {
    const changed = this.enabledValue !== value;
    if (this.storage.getItem(this.key(this.uid)) !== String(value)) invalidateBackupTestSnapshot();
    this.enabledValue = value;
    this.storage.setItem(this.key(this.uid), String(value));
    if (changed) this.dispatchEvent(new CustomEvent("change", { detail: { enabled: value, uid: this.uid } }));
  }

  connect(database: Database, uid: string | null): void {
    this.generation++;
    const generation = this.generation;
    this.unsubscribe?.(); this.unsubscribe = null;
    this.database = database; this.uid = uid;
    const cached = this.read(uid);
    this.readyValue = false;
    this.enabledValue = cached.value;
    this.dispatchEvent(new CustomEvent("change", { detail: { enabled: this.enabledValue, uid } }));
    if (!uid) { this.readyValue = true; this.dispatchEvent(new Event("ready")); return; }
    const settingRef = ref(database, ACCOUNT_PATH(uid));
    this.unsubscribe = onValue(settingRef, (snapshot) => {
      if (generation !== this.generation) return;
      const remote = snapshot.val();
      if (typeof remote === "boolean") this.apply(remote);
      else {
        const current = this.read(uid), guest = this.read(null);
        const initial = current.found ? current.value : guest.found ? guest.value : true;
        this.apply(initial);
        void runTransaction(settingRef, value => typeof value === "boolean" ? undefined : initial, { applyLocally: false }).catch(() => this.dispatchEvent(new CustomEvent("error", { detail: "Настройка сохранена на устройстве и синхронизируется при подключении к интернету." })));
      }
      this.readyValue = true; this.dispatchEvent(new Event("ready"));
    }, () => {
      if (generation === this.generation) { this.readyValue = true; this.dispatchEvent(new Event("ready")); this.dispatchEvent(new CustomEvent("error", { detail: "Не удалось получить общее состояние уведомлений. Локальная настройка продолжает действовать." })); }
    });
  }

  async setEnabled(value: boolean): Promise<void> {
    this.apply(value);
    if (!this.uid || !this.database) return;
    try { await set(ref(this.database, ACCOUNT_PATH(this.uid)), value); }
    catch { this.dispatchEvent(new CustomEvent("error", { detail: "Настройка сохранена на устройстве и будет синхронизирована при подключении к интернету." })); }
  }

  close(): void { this.generation++; this.unsubscribe?.(); this.unsubscribe = null; this.database = null; this.uid = null; }
}
