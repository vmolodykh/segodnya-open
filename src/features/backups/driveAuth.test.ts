import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import { assertSameGoogleAccount, DriveAuthorization } from "./driveAuth";

const firebaseUser = (providerUid: string) => ({ uid: `firebase-${providerUid}`, providerData: [{ providerId: "google.com", uid: providerUid }] }) as unknown as User;

describe("Google Drive account isolation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("accepts Drive access only for the Google subject linked to the Firebase user", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sub: "google-sub-a" }) });
    vi.stubGlobal("fetch", fetcher);
    await expect(assertSameGoogleAccount("synthetic-token", firebaseUser("google-sub-a"))).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects another Google account before any Drive API operation can use its token", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sub: "google-sub-b" }) });
    vi.stubGlobal("fetch", fetcher);
    await expect(assertSameGoogleAccount("synthetic-token", firebaseUser("google-sub-a"))).rejects.toThrow(/не совпадает/i);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects Firebase users without Google identity", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const user = { providerData: [{ providerId: "password", uid: "local" }] } as unknown as User;
    await expect(assertSameGoogleAccount("synthetic-token", user)).rejects.toThrow(/войдите.*Google/i);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("still validates Google subject when a test or platform token requester is injected", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sub: "google-sub-a" }) });
    vi.stubGlobal("fetch", fetcher);
    const requester = vi.fn(async () => ({ token: "memory-only-test-token", expiresAt: Date.now() + 60_000 }));
    const auth = new DriveAuthorization(requester);

    await expect(auth.getAccess(firebaseUser("google-sub-a"), false)).resolves.toMatchObject({ token: "memory-only-test-token" });
    expect(requester).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    await expect(auth.getAccess(firebaseUser("google-sub-b"), true)).rejects.toThrow(/не совпадает/i);
  });
});
