import { habitNotificationPatch } from "./habitNotificationAction";
import { get, onValue, ref, runTransaction, type Database, type DatabaseReference } from "firebase/database";
import { sameRtdbValue } from "../../core/sync/rtdbStateEquality";
import { isCalendarEvent, emptyOrganizer, mergeOrganizer, parseOrganizer, patchEntity, restoreLegacyNotes, wireOrganizer, type OrganizerEntity, type OrganizerKind, type OrganizerState } from "./domain";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem"> & { flush?(): Promise<void>; readCommitted?(key: string): Promise<string | null> };
const knownWireCollections = new Set(["categories", "assignments", "notes", "reminders", "occurrences"]);
function needsCompatibilityRewrite(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || !("collections" in raw)) return false;
  const collections = (raw as { collections?: unknown }).collections;
  if (!collections || typeof collections !== "object") return false;
  return Object.entries(collections as Record<string, unknown>).some(([name, items]) => !knownWireCollections.has(name) && Array.isArray(items) && items.length > 0);
}
export class OrganizerRepository extends EventTarget {
  private state = emptyOrganizer();
  private key = "segodnya_organizer_v1:guest";
  private uid: string | null = null;
  private target: DatabaseReference | null = null;
  private unsubscribe: (() => void) | null = null;
  private connectedUnsubscribe: (() => void) | null = null;
  private generation = 0;
  private busy = false;
  private pending = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private online = true;
  private readyToFlush = false;
  private lastBackupAt = 0;
  readonly counters = { events: 0, initialReads: 0, attempts: 0, commits: 0, noops: 0 };
  status = "Локально";
  localStatus = "Сохранено на устройстве";
  private persistenceEpoch = 0;
  private incoming = Promise.resolve();
  error = "";
  private storage: Storage;
  private deviceId: string;
  constructor(storage: Storage, deviceId: string, initialUid: string | null = null) {
    super(); this.storage = storage; this.deviceId = deviceId; this.uid = initialUid;
    this.key = `segodnya_organizer_v1:${initialUid ? `account:${encodeURIComponent(initialUid)}` : "guest"}`; this.load();
  }
  scopeUid(): string | null { return this.uid; }
  snapshot(): OrganizerState { return structuredClone(this.state); }
  entities(): ReadonlyArray<OrganizerEntity> { return this.state.entities; }
  notificationSnapshot(): OrganizerState { return { schemaVersion: 1, entities: this.state.entities.filter((item) => item.kind === "reminder" || item.kind === "occurrence" || item.preferenceId === "quietHours" || isCalendarEvent(item) || item.organizerFeature === "habit" || item.organizerFeature === "habitPolicy" || item.organizerFeature === "habitMark" || item.organizerFeature === "habitPeriod" || item.organizerFeature === "habitPeriodMark").map((item) => structuredClone(item)) }; }
  private load() {
    const raw = this.storage.getItem(this.key);
    // Invalid data is never replaced by an empty state. Leave the original intact for recovery.
    this.state = raw ? parseOrganizer(JSON.parse(raw)) : emptyOrganizer();
  }
  private persist(next: OrganizerState) {
    const text = JSON.stringify(next);
    this.storage.setItem(this.key, text); // Quota failure leaves in-memory state unchanged.
    this.state = next;
    const generation = this.generation, epoch = ++this.persistenceEpoch;
    if (this.storage.flush) {
      this.localStatus = "Сохраняем на устройстве…";
      void this.storage.flush().then(() => {
        if (generation === this.generation && epoch === this.persistenceEpoch) { this.localStatus = "Сохранено на устройстве"; this.dispatchEvent(new Event("persistence")); }
      }).catch(() => {
        if (generation === this.generation) { this.localStatus = "Не удалось сохранить на устройстве. Экспортируйте данные перед закрытием."; this.report("Ошибка локального сохранения", this.localStatus); this.dispatchEvent(new Event("persistence")); }
      });
    }
    this.dispatchEvent(new Event("change"));
  }
  private report(status: string, error = "") {
    if (this.status === status && this.error === error) return;
    this.status = status; this.error = error; this.dispatchEvent(new Event("status"));
  }
  backup(reason: string) {
    const key = `${this.key}:backups`;
    const previous = JSON.parse(this.storage.getItem(key) || "[]") as unknown[];
    this.storage.setItem(key, JSON.stringify([{ at: Date.now(), reason, state: this.state }, ...previous].slice(0, 10)));
  }
  async patchWithProtectiveBackup(reason: string, changes: Parameters<OrganizerRepository["patchMany"]>[0]) {
    const snapshot = this.state;
    const key = this.key;
    const generation = this.generation;
    this.backup(reason);
    await this.storage.flush?.();
    const backupKey = `${key}:backups`;
    const data = this.storage.readCommitted ? await this.storage.readCommitted(backupKey) : this.storage.getItem(backupKey);
    const [latest] = JSON.parse(data || "[]");
    if (generation !== this.generation || this.state !== snapshot || latest?.reason !== reason ||
        !sameRtdbValue(parseOrganizer(latest.state), snapshot)) {
      throw new Error("Не удалось проверить защитную копию или данные изменились.");
    }
    this.patchMany(changes);
  }
  private backupSnapshotValue(reason: string, state: OrganizerState) {
    const key = `${this.key}:backups`;
    const previous = JSON.parse(this.storage.getItem(key) || "[]") as unknown[];
    this.storage.setItem(key, JSON.stringify([{ at: Date.now(), reason, state }, ...previous].slice(0, 10)));
  }
  private async backupSnapshot(reason: string, state: OrganizerState) {
    this.backupSnapshotValue(reason, state);
    await this.storage.flush?.();
  }
  private async acceptRemote(remote: OrganizerState, generation: number, rawEnvelope?: Record<string, unknown>) {
    if (generation !== this.generation) return;
    let next = mergeOrganizer(this.state, remote);
    const restored = restoreLegacyNotes(next, this.deviceId);
    if (!sameRtdbValue(restored, next)) {
      await this.backupSnapshot("Перед миграцией заметок 1.0.1", next);
      if (generation !== this.generation) return;
      next = restored;
      this.persist(next);
      this.pending = true;
      this.storage.setItem(`${this.key}:pending`, "1");
      this.report("Есть неотправленные изменения");
      return;
    }
    if (!sameRtdbValue(next, this.state)) this.persist(next);
    const previousProjection = rawEnvelope?.notificationProjection as Record<string, unknown> | undefined;
    const expectedProjection = wireOrganizer(remote, Number(rawEnvelope?.revision) || 0, previousProjection).notificationProjection;
    const projectionRepairNeeded = !!previousProjection && (!sameRtdbValue(previousProjection.reminders, expectedProjection.reminders)
      || !sameRtdbValue(previousProjection.occurrences, expectedProjection.occurrences));
    if (!sameRtdbValue(next, remote) || projectionRepairNeeded || needsCompatibilityRewrite(rawEnvelope)) {
      this.pending = true; this.storage.setItem(`${this.key}:pending`, "1"); if (this.readyToFlush && !this.sendTimer) void this.flush();
    } else if (!this.busy) {
      this.pending = false; this.storage.setItem(`${this.key}:pending`, "0"); this.report("Синхронизировано");
    }
  }
  async migrateLocalLegacyNotes(): Promise<boolean> {
    const next = restoreLegacyNotes(this.state, this.deviceId);
    if (sameRtdbValue(next, this.state)) return false;
    await this.backupSnapshot("Перед миграцией заметок 1.0.1", this.state);
    this.persist(next); this.pending = true; this.storage.setItem(`${this.key}:pending`, "1");
    if (this.target) void this.flush();
    return true;
  }
  applyNotificationAction(action: { scope: string; id: string; habitDay?: string; at: number; state: "done" | "snoozed"; snoozeUntil: number; recordedAt: number }): boolean {
    if (action.scope !== (this.uid || "guest") || (this.uid && !this.readyToFlush)) return false;
    if (action.id.startsWith("habit:")) {
      const patch = habitNotificationPatch(this.state, action);
      if (patch) this.patch(patch.id, patch.kind, patch.fields, action.recordedAt);
      return true;
    }
    const reminder = this.state.entities.find(item => item.kind === "reminder" && item.id === action.id);
    if (!reminder) return false;
    if (reminder.deletedAt) return true;
    const id = `occurrence:${action.id}:${action.at}`;
    const occurrence = this.state.entities.find(item => item.id === id);
    if (occurrence?.state === "done" || Number(occurrence?.updatedAt || 0) > action.recordedAt
      || Number(occurrence?.notificationActionAt || 0) >= action.recordedAt) return true;
    this.patch(id, "occurrence", { reminderId: action.id, at: action.at, state: action.state,
      snoozeUntil: action.snoozeUntil, deletedAt: 0, notificationActionAt: action.recordedAt }, action.recordedAt);
    return true;
  }
  patch(id: string, kind: OrganizerKind, values: Record<string, unknown>, actionClock?: number) {
    const next = patchEntity(this.state, id, kind, values, this.deviceId, actionClock ?? Date.now(), actionClock);
    if (sameRtdbValue(this.state, next)) return;
    if (this.state.entities.length && (values.deletedAt || Date.now() - this.lastBackupAt > 300000)) {
      this.backup(values.deletedAt ? "Перед удалением" : "Автокопия"); this.lastBackupAt = Date.now();
    }
    this.persist(next); this.pending = true;
    this.storage.setItem(`${this.key}:pending`, "1");
    if (this.target) {
      this.report("Есть неотправленные изменения");
      if (this.sendTimer) clearTimeout(this.sendTimer);
      this.sendTimer = setTimeout(() => { this.sendTimer = null; void this.flush(); }, 400);
    }
  }
  patchMany(changes: ReadonlyArray<{ id: string; kind: OrganizerKind; values: Record<string, unknown> }>) {
    let next = this.state;
    for (const change of changes) next = patchEntity(next, change.id, change.kind, change.values, this.deviceId);
    if (sameRtdbValue(this.state, next)) return;
    this.persist(next); this.pending = true; this.storage.setItem(`${this.key}:pending`, "1");
    if (this.target) {
      this.report("Есть неотправленные изменения");
      if (this.sendTimer) clearTimeout(this.sendTimer);
      this.sendTimer = setTimeout(() => { this.sendTimer = null; void this.flush(); }, 400);
    }
  }
  import(value: unknown) {
    const parsed = parseOrganizer(value);
    this.backup("Перед импортом");
    let next = mergeOrganizer(this.state, parsed);
    const restored = restoreLegacyNotes(next, this.deviceId);
    if (!sameRtdbValue(restored, next)) { this.backupSnapshotValue("Перед миграцией заметок из импорта 1.0.1", next); next = restored; }
    this.persist(next);
    this.pending = true; this.storage.setItem(`${this.key}:pending`, "1");
    void this.flush();
  }
  async importAndWait(value: unknown, timeoutMs = 60_000): Promise<void> {
    if (!this.uid || !this.target || !this.readyToFlush) throw new Error("Синхронизация органайзера не готова. Подключитесь к Google и дождитесь завершения синхронизации.");
    this.import(value);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.error) throw new Error("Не удалось синхронизировать объединённые данные органайзера.");
      if (!this.pending && !this.busy && this.status === "Синхронизировано" && this.readyToFlush) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Синхронизация органайзера не завершилась вовремя. Данные сохранены локально и будут отправлены позже.");
  }
  async connect(database: Database, uid: string | null, transferGuest = false) {
    if (this.target && uid === this.uid) return;
    const guest = this.uid === null ? this.snapshot() : null;
    this.generation++; this.unsubscribe?.(); this.connectedUnsubscribe?.();
    this.unsubscribe = null; this.connectedUnsubscribe = null;
    if (this.retry) clearTimeout(this.retry);
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.sendTimer = null;
    this.retry = null; this.busy = false; this.target = null; this.readyToFlush = false;
    this.uid = uid; this.key = `segodnya_organizer_v1:${uid ? `account:${encodeURIComponent(uid)}` : "guest"}`;
    this.load(); this.pending = this.storage.getItem(`${this.key}:pending`) === "1";
    if (transferGuest && uid && guest?.entities.length) this.import(guest);
    this.dispatchEvent(new Event("change"));
    if (!uid) { this.report("Локально"); return; }
    const generation = this.generation;
    let initialReadRunning = false;
    this.online = false;
    this.target = ref(database, `segodnya/v2/users/${uid}/organizer`);
    this.report("Подключаем новые разделы…");
    const primeRemote = async () => {
      if (generation !== this.generation || this.readyToFlush || initialReadRunning || !this.online || !this.target) return;
      initialReadRunning = true;
      try {
        const target = this.target;
        this.counters.initialReads++;
        const snapshot = await get(target);
        if (generation !== this.generation) return;
        const rawEnvelope = snapshot.val();
        const remote = parseOrganizer(rawEnvelope);
        this.incoming = this.incoming.then(() => this.acceptRemote(remote, generation,
          rawEnvelope && typeof rawEnvelope === "object" ? rawEnvelope as Record<string, unknown> : undefined));
        await this.incoming;
        if (generation !== this.generation) return;
        this.readyToFlush = true;
        this.dispatchEvent(new Event("sync-ready"));
        if (this.pending) void this.flush();
        else if (!this.busy) this.report("Синхронизировано");
      } catch (error) {
        if (generation !== this.generation) return;
        this.report("Ошибка новых разделов", error instanceof Error ? error.message : "Не удалось сверить облачные данные");
        if (!this.retry) this.retry = setTimeout(() => { this.retry = null; void primeRemote(); }, 15000);
      } finally { initialReadRunning = false; }
    };
    this.connectedUnsubscribe = onValue(ref(database, ".info/connected"), (snap) => {
      if (generation !== this.generation) return;
      this.online = snap.val() === true;
      if (!this.online) this.report(this.pending ? "Офлайн · изменения сохранены" : "Офлайн");
      else if (!this.readyToFlush) void primeRemote();
      else if (this.pending) void this.flush();
      else if (!this.busy && !this.error) this.report("Синхронизировано");
    });
    this.unsubscribe = onValue(this.target, (snap) => {
      if (generation !== this.generation) return;
      this.counters.events++;
      try {
        const rawEnvelope = snap.val();
        const remote = parseOrganizer(rawEnvelope);
        this.incoming = this.incoming.then(() => this.acceptRemote(remote, generation,
          rawEnvelope && typeof rawEnvelope === "object" ? rawEnvelope as Record<string, unknown> : undefined)).catch((error: unknown) => {
          if (generation === this.generation) this.report("Ошибка миграции заметок", error instanceof Error ? error.message : "Не удалось сохранить защитную копию");
        });
      } catch (error) { this.report("Ошибка новых разделов", error instanceof Error ? error.message : "Неверный формат облачных данных"); }
    }, (error) => this.report("Ошибка новых разделов", error.message || "Не удалось прочитать облако"));
  }
  async flush(): Promise<void> {
    if (!this.target || !this.pending || this.busy || !this.online || !this.readyToFlush) return;
    const target = this.target, generation = this.generation;
    this.busy = true; this.report("Синхронизация новых разделов…");
    const sent = this.snapshot();
    try {
      await this.storage.flush?.();
      this.counters.attempts++;
      const result = await runTransaction(target, (raw) => {
        const envelope = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
        const remote = parseOrganizer(raw), next = mergeOrganizer(sent, remote);
        const previousProjection = envelope.notificationProjection as Record<string, unknown> | undefined;
        const nextProjection = wireOrganizer(next, (Number(envelope.revision) || 0) + 1, previousProjection).notificationProjection;
        const projectionRepairNeeded = !!previousProjection && (!sameRtdbValue(previousProjection.reminders, nextProjection.reminders)
          || !sameRtdbValue(previousProjection.occurrences, nextProjection.occurrences));
        if (sameRtdbValue(remote, next) && !projectionRepairNeeded && !needsCompatibilityRewrite(raw)) return undefined;
        return wireOrganizer(next, (Number(envelope.revision) || 0) + 1, envelope.notificationProjection as Record<string, unknown> | undefined);
      }, { applyLocally: false });
      if (generation !== this.generation) return;
      if (result.committed) this.counters.commits++; else this.counters.noops++;
      const next = mergeOrganizer(this.state, parseOrganizer(result.snapshot.val()));
      if (!sameRtdbValue(next, this.state)) this.persist(next);
      this.pending = !sameRtdbValue(next, parseOrganizer(result.snapshot.val()));
      this.storage.setItem(`${this.key}:pending`, this.pending ? "1" : "0");
      this.report(this.pending ? "Есть неотправленные изменения" : "Синхронизировано");
    } catch (error) {
      if (generation !== this.generation) return;
      this.report("Ошибка новых разделов", error instanceof Error ? error.message : "Не удалось отправить изменения");
      this.retry = setTimeout(() => { this.retry = null; void this.flush(); }, 15000);
    } finally {
      if (generation === this.generation) { this.busy = false; if (this.pending && !this.retry && !this.error && !this.sendTimer) void this.flush(); }
    }
  }
  close() {
    this.generation++; this.unsubscribe?.(); this.connectedUnsubscribe?.();
    if (this.retry) clearTimeout(this.retry); if (this.sendTimer) clearTimeout(this.sendTimer);
    this.target = null; this.unsubscribe = null; this.connectedUnsubscribe = null; this.readyToFlush = false;
  }
  syncDiagnostics() { return { uid: this.uid, status: this.status, pending: this.pending, busy: this.busy, ready: this.readyToFlush, error: !!this.error }; }
  async flushLocalStorage(): Promise<void> { await this.storage.flush?.(); }
  restoreLatestBackup(): boolean {
    const backups = JSON.parse(this.storage.getItem(`${this.key}:backups`) || "[]") as { state?: unknown }[];
    if (!backups[0]?.state) return false;
    const state = parseOrganizer(backups[0].state); this.import(state); return true;
  }
}
