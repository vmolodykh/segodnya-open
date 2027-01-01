import * as webpush from "web-push";
import { verifyFirebaseToken, databaseReaderToken } from "./auth";
import { nextReminderAt, type ReminderSource } from "./schedule";

export interface Env { DB: D1Database; FIREBASE_READER_JSON: string; VAPID_PUBLIC_KEY: string; VAPID_PRIVATE_KEY: string; INTERNAL_SECRET: string; PUBLIC_ORIGIN: string; SENDING_ENABLED: string }
export type Projection = { revision?: number; reminders?: ReminderSource["reminder"][]; occurrences?: (ReminderSource["occurrences"][number] & { reminderId: string; deletedAt?: number })[]; notificationsEnabled?: boolean } | null;
type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type Job = { uid: string; id: string; revision: number; source: string; next_at: number; event_at: number; scheduled: number; lease_until: number };
const origins = new Set(["https://app.segodnya.example", "https://localhost"]);
const json = (value: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
const secureEqual = (a: string, b: string) => { let diff = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return diff === 0; };
const hash = async (value: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
export function validSubscription(value: unknown): value is Subscription {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Subscription>;
  try {
    const url = new URL(candidate.endpoint || "");
    const allowed = url.hostname === "fcm.googleapis.com" || url.hostname === "updates.push.services.mozilla.com" || url.hostname.endsWith(".notify.windows.com") || url.hostname === "web.push.apple.com";
    return allowed && url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") && url.href.length < 4096
      && /^[\w-]{80,100}$/.test(candidate.keys?.p256dh || "") && /^[\w-]{20,30}$/.test(candidate.keys?.auth || "");
  } catch { return false; }
}
async function user(request: Request): Promise<string> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") || "";
  return verifyFirebaseToken(token);
}
async function readProjection(env: Env, uid: string): Promise<Projection> {
  const token = await databaseReaderToken(env.FIREBASE_READER_JSON);
  const base = `https://demo-segodnya-preview-default-rtdb.firebaseio.com/segodnya/v2/users/${encodeURIComponent(uid)}`;
  const headers = { Authorization: `Bearer ${token}` };
  const [projectionResponse, settingResponse] = await Promise.all([
    fetch(`${base}/organizer/notificationProjection.json`, { headers }),
    fetch(`${base}/notificationSettings/allEnabled.json`, { headers }),
  ]);
  if (!projectionResponse.ok || !settingResponse.ok) throw new Error("Unable to read reminder projection or notification setting");
  const projection = await projectionResponse.json() as Projection;
  const enabled = await settingResponse.json();
  return { ...(projection || {}), notificationsEnabled: enabled !== false };
}
export async function refreshProjection(env: Env, uid: string, force = false, reader = readProjection) {
  if (!(await env.DB.prepare("SELECT id FROM subscriptions WHERE uid=? LIMIT 1").bind(uid).first())) return;
  const value = await reader(env, uid);
  const revision = Number(value?.revision) || 0;
  const reminders = (value?.notificationsEnabled === false ? [] : value?.reminders || []).filter((item) => !item.deletedAt && item.enabled);
  const occurrences = value?.occurrences || [];
  const rows = reminders.map((reminder) => ({ id: reminder.id, source: JSON.stringify({ reminder, occurrences: occurrences.filter((item) => item.reminderId === reminder.id && !item.deletedAt) }) }));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO jobs(uid,id,revision,source,next_at,scheduled,lease_until,event_at)
      SELECT ?,json_extract(value,'$.id'),?,json_extract(value,'$.source'),?,0,0,0 FROM json_each(?) WHERE true
      ON CONFLICT(uid,id) DO UPDATE SET revision=excluded.revision,source=excluded.source,next_at=excluded.next_at,scheduled=0,lease_until=0,event_at=0
      WHERE jobs.revision<excluded.revision OR (?=1 AND jobs.revision=excluded.revision)`).bind(uid, revision, now, JSON.stringify(rows), force ? 1 : 0),
    env.DB.prepare("UPDATE jobs SET next_at=0,revision=?,lease_until=0 WHERE uid=? AND revision<=? AND id NOT IN (SELECT json_extract(value,'$.id') FROM json_each(?))").bind(revision, uid, revision, JSON.stringify(rows)),
  ]);
}
export async function deliver(env: Env, uid: string, id: string, fetcher: typeof fetch = fetch, reader = readProjection) {
  const now = Date.now();
  const claim = await env.DB.prepare("UPDATE jobs SET lease_until=? WHERE uid=? AND id=? AND next_at>0 AND next_at<=? AND lease_until<?").bind(now + 90000, uid, id, now, now).run();
  if (!claim.meta.changes) return;
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE uid=? AND id=?").bind(uid, id).first<Job>(); if (!job) return;
  const currentProjection = await reader(env, uid);
  if (currentProjection?.notificationsEnabled === false) {
    await env.DB.prepare("UPDATE jobs SET next_at=0,lease_until=0 WHERE uid=? AND id=?").bind(uid, id).run(); return;
  }
  const source = JSON.parse(job.source) as ReminderSource;
  let at: number;
  try { at = job.scheduled ? job.event_at || job.next_at : nextReminderAt(source, now - 60000); }
  catch { await env.DB.prepare("UPDATE jobs SET next_at=0,lease_until=0 WHERE uid=? AND id=? AND revision=?").bind(uid, id, job.revision).run(); return; }
  if (at > now) { await env.DB.prepare("UPDATE jobs SET next_at=?,event_at=?,scheduled=1,lease_until=0 WHERE uid=? AND id=? AND revision=?").bind(at, at, uid, id, job.revision).run(); return; }
  let retry = false;
  if (at > 0 && now - at <= 6 * 3600000) {
    const subscriptions = await env.DB.prepare("SELECT * FROM subscriptions WHERE uid=?").bind(uid).all<{ id: string; endpoint: string; keys_json: string }>();
    for (const subscription of subscriptions.results) {
      const sent = await env.DB.prepare("SELECT at FROM deliveries WHERE uid=? AND reminder_id=? AND at=? AND subscription_id=?").bind(uid, id, at, subscription.id).first();
      if (sent) continue;
      const details = webpush.generateRequestDetails({ endpoint: subscription.endpoint, keys: JSON.parse(subscription.keys_json) }, JSON.stringify({ uid, reminderId: id, title: source.reminder.title || "Напоминание", at }), {
        vapidDetails: { subject: "https://app.segodnya.example", publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }, TTL: 3600, urgency: "high",
      });
      try {
        const result = await fetcher(details.endpoint, { method: "POST", headers: details.headers, body: details.body ? Uint8Array.from(details.body).buffer : undefined, redirect: "error" });
        if (result.status === 404 || result.status === 410) await env.DB.prepare("DELETE FROM subscriptions WHERE id=? AND uid=?").bind(subscription.id, uid).run();
        else if (result.ok) await env.DB.prepare("INSERT OR IGNORE INTO deliveries(uid,reminder_id,at,subscription_id,created_at) VALUES(?,?,?,?,?)").bind(uid, id, at, subscription.id, now).run();
        else retry = true;
      } catch { retry = true; }
    }
  }
  const next = retry ? now + 60000 : nextReminderAt(source, now);
  await env.DB.prepare("UPDATE jobs SET next_at=?,event_at=?,scheduled=1,lease_until=0 WHERE uid=? AND id=? AND revision=?").bind(next, retry ? at : next, uid, id, job.revision).run();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    const cors: Record<string, string> = origins.has(origin) ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization,Content-Type", "Access-Control-Allow-Methods": "POST,DELETE,OPTIONS", Vary: "Origin" } : {};
    if (url.pathname === "/health") return json({ service: "segodnya-reminder-push", enabled: env.SENDING_ENABLED === "true" });
    if (url.pathname === "/push-config") return json({ enabled: env.SENDING_ENABLED === "true", vapidPublicKey: env.VAPID_PUBLIC_KEY, registrationUrl: `${url.origin}/subscriptions`, refreshUrl: `${url.origin}/refresh` }, 200, cors);
    if (request.method === "OPTIONS") return new Response(null, { status: origins.has(origin) ? 204 : 403, headers: cors });
    if (url.pathname === "/internal/preflight") {
      if (request.method !== "POST" || !env.INTERNAL_SECRET || !secureEqual(request.headers.get("Authorization") || "", `Bearer ${env.INTERNAL_SECRET}`)) return json({ error: "Forbidden" }, 403);
      try {
        const token = await databaseReaderToken(env.FIREBASE_READER_JSON);
        const response = await fetch("https://demo-segodnya-preview-default-rtdb.firebaseio.com/segodnya/v2/users/__segodnya_release_probe_1_0_0__/organizer/notificationProjection.json", { headers: { Authorization: `Bearer ${token}` } });
        return json({ databaseReaderVerified: response.ok, emptyProbe: response.ok && await response.json() === null }, response.ok ? 200 : 503);
      } catch { return json({ databaseReaderVerified: false }, 503); }
    }
    if (url.pathname === "/internal/deliver") {
      if (request.method !== "POST" || !env.INTERNAL_SECRET || !secureEqual(request.headers.get("Authorization") || "", `Bearer ${env.INTERNAL_SECRET}`)) return json({ error: "Forbidden" }, 403);
      if (env.SENDING_ENABLED !== "true") return new Response(null, { status: 204 });
      const body = await request.json() as { uid: string; id: string };
      await deliver(env, body.uid, body.id); return new Response(null, { status: 204 });
    }
    if (origin && !origins.has(origin)) return json({ error: "Origin not allowed" }, 403);
    if (env.SENDING_ENABLED !== "true") return json({ error: "Фоновая доставка ещё не подключена" }, 503, cors);
    let uid: string; try { uid = await user(request); } catch { return json({ error: "Требуется действующий вход через Google" }, 401, cors); }
    try {
      if (url.pathname === "/subscriptions" && request.method === "POST") {
        if (Number(request.headers.get("Content-Length")) > 10000) return json({ error: "Request too large" }, 413, cors);
        const body = await request.json() as { subscription?: unknown };
        if (!validSubscription(body.subscription)) return json({ error: "Неверная подписка браузера" }, 400, cors);
        const subscription = body.subscription, id = await hash(subscription.endpoint);
        const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM subscriptions WHERE uid=? AND id<>?").bind(uid, id).first<{ count: number }>();
        if (Number(count?.count) >= 5) return json({ error: "Можно подключить до пяти браузеров. Отключите уведомления на одном из прежних устройств." }, 409, cors);
        await env.DB.prepare("INSERT INTO subscriptions(id,uid,endpoint,keys_json,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET uid=excluded.uid,endpoint=excluded.endpoint,keys_json=excluded.keys_json").bind(id, uid, subscription.endpoint, JSON.stringify(subscription.keys), Date.now()).run();
        await refreshProjection(env, uid, true); return json({ subscribed: true }, 200, cors);
      }
      if (url.pathname === "/refresh" && request.method === "POST") { await refreshProjection(env, uid, true); return new Response(null, { status: 204, headers: cors }); }
      if (url.pathname === "/subscriptions" && request.method === "DELETE") {
        const body = await request.json() as { endpoint?: string };
        await env.DB.prepare("DELETE FROM subscriptions WHERE uid=? AND id=?").bind(uid, await hash(body.endpoint || "")).run(); return new Response(null, { status: 204, headers: cors });
      }
      return json({ error: "Not found" }, 404, cors);
    } catch { return json({ error: "Сервис фоновых уведомлений временно недоступен. Локальные напоминания сохранены." }, 503, cors); }
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    if (env.SENDING_ENABLED !== "true" || !env.PUBLIC_ORIGIN || !env.INTERNAL_SECRET) return;
    const now = Date.now();
    const jobs = await env.DB.prepare("SELECT uid,id FROM jobs WHERE next_at>0 AND next_at<=? AND lease_until<? ORDER BY next_at LIMIT 35").bind(now, now).all<{ uid: string; id: string }>();
    await Promise.all(jobs.results.map(async (job) => { await fetch(`${env.PUBLIC_ORIGIN}/internal/deliver`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.INTERNAL_SECRET}` }, body: JSON.stringify(job) }); }));
    if (new Date(now).getUTCMinutes() === 0) await env.DB.prepare("DELETE FROM deliveries WHERE created_at<?").bind(now - 30 * 86400000).run();
  },
} satisfies ExportedHandler<Env>;
