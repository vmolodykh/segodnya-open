// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createECDH } from "node:crypto";
import * as webpush from "web-push";
import { deliver, refreshProjection, type Env, type Projection } from "./index";

class SqliteD1 {
  readonly sqlite = new DatabaseSync(":memory:");
  constructor() { this.sqlite.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8")); }
  prepare(sql: string) {
    const execute = (parameters: (string | number)[]) => ({
      run: async () => { const result = this.sqlite.prepare(sql).run(...parameters); return { success: true, meta: { changes: Number(result.changes) } }; },
      first: async () => this.sqlite.prepare(sql).get(...parameters) || null,
      all: async () => ({ results: this.sqlite.prepare(sql).all(...parameters), success: true }),
    });
    return { bind: (...parameters: (string | number)[]) => execute(parameters), ...execute([]) };
  }
  async batch(statements: { run(): Promise<unknown> }[]) {
    this.sqlite.exec("BEGIN"); try { const result = []; for (const statement of statements) result.push(await statement.run()); this.sqlite.exec("COMMIT"); return result; }
    catch (error) { this.sqlite.exec("ROLLBACK"); throw error; }
  }
}
describe("Web Push projection SQL and delivery lifecycle", () => {
  it("projects only subscribed UID schedules, encrypts one delivery and ignores stale refreshes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-13T05:05:30Z"));
    const database = new SqliteD1();
    try {
      const vapid = webpush.generateVAPIDKeys(), client = createECDH("prime256v1"); client.generateKeys();
      const keys = { p256dh: client.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") };
      await database.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,?)").bind("sub", "uid", "https://fcm.googleapis.com/fcm/send/synthetic", JSON.stringify(keys), Date.now()).run();
      const env = { DB: database as unknown as D1Database, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey } as Env;
      const initial: Projection = { revision: 1, reminders: [{ id: "r", title: "Synthetic secret content", enabled: true, schedule: { repeat: "once", startDate: "2026-11-13", times: ["05:05"], zone: "UTC" } }], occurrences: [] };
      const reader = vi.fn().mockResolvedValue(initial);
      await refreshProjection(env, "other-uid", false, reader); expect(reader).not.toHaveBeenCalled();
      await refreshProjection(env, "uid", false, reader);
      const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
      await deliver(env, "uid", "r", fetcher, async () => initial); await deliver(env, "uid", "r", fetcher, async () => initial);
      expect(fetcher).toHaveBeenCalledTimes(1);
      const request = fetcher.mock.calls[0][1] as RequestInit;
      expect(Buffer.from(request.body as ArrayBuffer).toString()).not.toContain("Synthetic secret content");
      expect(database.sqlite.prepare("SELECT COUNT(*) AS count FROM deliveries").get()?.count).toBe(1);
      await refreshProjection(env, "uid", false, async () => ({ revision: 2, reminders: [] }));
      await refreshProjection(env, "uid", true, async () => initial);
      const job = database.sqlite.prepare("SELECT revision,next_at FROM jobs WHERE uid='uid' AND id='r'").get();
      expect(job?.revision).toBe(2); expect(job?.next_at).toBe(0);
    } finally { database.sqlite.close(); vi.useRealTimers(); }
  });

  it("clears account jobs when notifications are off and rechecks the flag before delivery", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-13T05:05:30Z"));
    const database = new SqliteD1();
    try {
      await database.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,?)").bind("sub", "uid", "https://fcm.googleapis.com/fcm/send/synthetic", JSON.stringify({ p256dh: "a", auth: "b" }), Date.now()).run();
      const env = { DB: database as unknown as D1Database } as Env;
      const enabled: Projection = { revision: 1, notificationsEnabled: true, reminders: [{ id: "r", enabled: true, schedule: { repeat: "once", startDate: "2026-11-13", times: ["05:05"], zone: "UTC" } }], occurrences: [] };
      await refreshProjection(env, "uid", false, async () => enabled);
      const disabled: Projection = { ...enabled, revision: 2, notificationsEnabled: false };
      await refreshProjection(env, "uid", false, async () => disabled);
      expect(database.sqlite.prepare("SELECT next_at FROM jobs WHERE uid='uid' AND id='r'").get()?.next_at).toBe(0);
      await refreshProjection(env, "uid", true, async () => enabled);
      const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
      await deliver(env, "uid", "r", fetcher, async () => disabled);
      expect(fetcher).not.toHaveBeenCalled();
      expect(database.sqlite.prepare("SELECT next_at FROM jobs WHERE uid='uid' AND id='r'").get()?.next_at).toBe(0);
    } finally { database.sqlite.close(); vi.useRealTimers(); }
  });
});
