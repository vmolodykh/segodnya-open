// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as webpush from "web-push";
import { createECDH } from "node:crypto";
import { validSubscription } from "./index";
import { nextReminderAt } from "./schedule";
import { verifyFirebaseToken } from "./auth";

describe("Web Push server boundary", () => {
  it("accepts browser push endpoints and rejects private/untrusted destinations", () => {
    const keys = { p256dh: "a".repeat(87), auth: "b".repeat(22) };
    expect(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/test", keys })).toBe(true);
    for (const endpoint of ["http://fcm.googleapis.com/test", "https://localhost/test", "https://169.254.169.254/test", "https://example.com/test", "https://fcm.googleapis.com.evil.test/test"]) expect(validSubscription({ endpoint, keys })).toBe(false);
  });
  it("creates encrypted aes128gcm push requests with VAPID authentication", () => {
    const vapid = webpush.generateVAPIDKeys(), client = createECDH("prime256v1"); client.generateKeys();
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/synthetic", keys: { p256dh: client.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") } };
    const result = webpush.generateRequestDetails(subscription, JSON.stringify({ reminderId: "synthetic", title: "Synthetic" }), { vapidDetails: { subject: "https://app.segodnya.example", publicKey: vapid.publicKey, privateKey: vapid.privateKey } });
    expect(result.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(result.headers.Authorization).toContain("vapid"); expect(result.body?.toString()).not.toContain("Synthetic");
  });
  it("computes future schedules, excludes completed occurrences and supports snooze", () => {
    const source = { reminder: { id: "r", enabled: true, schedule: { repeat: "daily", startDate: "2026-01-01", times: ["08:00", "18:00"], zone: "Asia/Novosibirsk" } }, occurrences: [{ at: Date.parse("2026-02-01T11:00:00Z"), state: "done" }] };
    expect(nextReminderAt(source, Date.parse("2026-02-01T02:00:00Z"))).toBe(Date.parse("2026-02-02T01:00:00Z"));
    source.occurrences = [{ at: Date.parse("2026-02-01T11:00:00Z"), state: "snoozed", snoozeUntil: Date.parse("2026-02-01T12:00:00Z") } as typeof source.occurrences[number]];
    expect(nextReminderAt(source, Date.parse("2026-02-01T02:00:00Z"))).toBe(Date.parse("2026-02-01T12:00:00Z"));
  });
  it("verifies signed Firebase JWTs and rejects forged or expired identities", async () => {
    const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const jwk = { ...await crypto.subtle.exportKey("jwk", keys.publicKey), kid: "synthetic-key", alg: "RS256" };
    const now = Date.now(), claims = { sub: "synthetic-uid", aud: "demo-segodnya-preview", iss: "https://securetoken.google.com/demo-segodnya-preview", iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 3600 };
    const h = Buffer.from(JSON.stringify({ alg: "RS256", kid: jwk.kid })).toString("base64url"), b = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(`${h}.${b}`));
    const token = `${h}.${b}.${Buffer.from(signature).toString("base64url")}`;
    const fetcher = (async () => new Response(JSON.stringify({ keys: [jwk] }))) as typeof fetch;
    expect(await verifyFirebaseToken(token, fetcher, now)).toBe("synthetic-uid");
    await expect(verifyFirebaseToken(`${h}.${b}.AAAA`, fetcher, now)).rejects.toThrow();
    await expect(verifyFirebaseToken(token, fetcher, now + 7200000)).rejects.toThrow();
    await expect(verifyFirebaseToken("none.fake.token", fetcher, now)).rejects.toThrow();
  });
});
