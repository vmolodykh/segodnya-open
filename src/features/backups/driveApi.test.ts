import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleDriveApi } from "./driveApi";

const jsonResponse = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("Google Drive REST client", () => {
  it("creates a visible private folder and never requests public sharing", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ files: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "folder-1", name: "Сегодня — резервные копии", mimeType: "application/vnd.google-apps.folder" }));
    const api = new GoogleDriveApi(async () => ({ token: "memory-only-access-token", uid: "uid-1", expiresAt: Date.now() + 60_000 }), fetcher);
    const folder = await api.ensureBackupFolder(undefined, true);
    expect(folder.id).toBe("folder-1");
    expect(fetcher).toHaveBeenCalledTimes(2);
    const firstCall = fetcher.mock.calls[0];
    const secondCall = fetcher.mock.calls[1];
    expect(firstCall).toBeDefined();
    expect(secondCall).toBeDefined();
    expect(new Headers(firstCall?.[1]?.headers).get("Authorization")).toBe("Bearer memory-only-access-token");
    const createBody = JSON.parse(secondCall?.[1]?.body as string);
    expect(createBody.mimeType).toBe("application/vnd.google-apps.folder");
    expect(createBody.permissions).toBeUndefined();
    expect(fetcher.mock.calls.every(([url]) => !String(url).includes("permissions"))).toBe(true);
    const folderSearch = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(folderSearch.searchParams.get("q")).toContain("appProperties has { key='segodnyaBackupFolder' and value='1' }");
    expect(folderSearch.searchParams.get("fields")).toContain("appProperties");
  });

  it("reuses an app-owned folder found by its private marker", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(jsonResponse({ files: [{
      id: "app-folder", name: "Сегодня — резервные копии", mimeType: "application/vnd.google-apps.folder",
      appProperties: { segodnyaBackupFolder: "1" },
    }] }));
    const api = new GoogleDriveApi(async () => ({ token: "fake", uid: "uid-a", expiresAt: Date.now() + 60_000 }), fetcher);
    await expect(api.ensureBackupFolder()).resolves.toMatchObject({ id: "app-folder" });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("does not adopt a same-named folder unless its private app marker matches", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ id: "same-name", name: "Сегодня — резервные копии", mimeType: "application/vnd.google-apps.folder" }))
      .mockResolvedValueOnce(jsonResponse({ files: [{ id: "unmarked", name: "Сегодня — резервные копии", mimeType: "application/vnd.google-apps.folder" }] }))
      .mockResolvedValueOnce(jsonResponse({ id: "app-folder", name: "Сегодня — резервные копии", mimeType: "application/vnd.google-apps.folder", appProperties: { segodnyaBackupFolder: "1" } }));
    const api = new GoogleDriveApi(async () => ({ token: "fake", uid: "uid-a", expiresAt: Date.now() + 60_000 }), fetcher);
    const folder = await api.ensureBackupFolder("same-name");
    expect(folder.id).toBe("app-folder");
    expect(fetcher).toHaveBeenCalledTimes(3);
    const created = JSON.parse(fetcher.mock.calls[2]?.[1]?.body as string);
    expect(created.appProperties.segodnyaBackupFolder).toBe("1");
  });

  it("retries an expired access token only after invalidating the in-memory token", async () => {
    let token = "expired";
    const access = vi.fn(async () => ({ token, uid: "uid-1", expiresAt: Date.now() + 60_000 }));
    const invalidate = vi.fn(() => { token = "fresh"; });
    const fetcher = vi.fn().mockResolvedValueOnce(jsonResponse({ error: { status: "UNAUTHENTICATED" } }, 401)).mockResolvedValueOnce(jsonResponse({ files: [] }));
    const api = new GoogleDriveApi(access, fetcher, invalidate);
    await expect(api.listArchives("folder-1")).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("does not blindly retry a non-idempotent archive upload after an uncertain response", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ error: { status: "UNAVAILABLE" } }, 503));
    const api = new GoogleDriveApi(async () => ({ token: "fake-token", uid: "uid-1", expiresAt: Date.now() + 60_000 }), fetcher);
    await expect(api.uploadArchive("folder-1", "backup.json", "{}", { sha256: "fake" })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("requests the updated verification marker in the PATCH response", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ id: "archive-1", appProperties: { sha256: "abc", verified: "pending" } }))
      .mockResolvedValueOnce(jsonResponse({ id: "archive-1", appProperties: { sha256: "abc", verified: "true" } }));
    const api = new GoogleDriveApi(async () => ({ token: "fake", uid: "uid-a", expiresAt: Date.now() + 60_000 }), fetcher);
    await expect(api.markArchiveVerified("archive-1")).resolves.toMatchObject({ appProperties: { sha256: "abc", verified: "true" } });
    const patchUrl = new URL(String(fetcher.mock.calls[1]?.[0]));
    expect(patchUrl.searchParams.get("fields")).toBe("id,appProperties");
  });

  it("reports Drive storage exhaustion without retrying or treating it as success", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ error: { errors: [{ reason: "storageQuotaExceeded" }] } }, 403));
    const api = new GoogleDriveApi(async () => ({ token: "fake", uid: "uid-a", expiresAt: Date.now() + 60_000 }), fetcher);
    await expect(api.listArchives("folder")).rejects.toMatchObject({ code: "storageQuotaExceeded", message: "В Google Диске закончилось свободное место" });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("does not claim success when a revoked or missing Drive scope is rejected", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ error: { status: "PERMISSION_DENIED", message: "Insufficient Permission" } }, 403));
    const api = new GoogleDriveApi(async () => ({ token: "revoked-scope", uid: "uid-a", expiresAt: Date.now() + 60_000 }), fetcher);
    await expect(api.listArchives("fixture-folder")).rejects.toMatchObject({ status: 403, message: "Google Диск отклонил запрос. Проверьте разрешение и доступность Drive API" });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("uses bounded retries for offline idempotent reads", async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError("offline"));
    const api = new GoogleDriveApi(async () => ({ token: "fake", uid: "uid-a", expiresAt: Date.now() + 60_000 }), fetcher);
    await expect(api.listArchives("folder")).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("invokes the browser global fetch with its required receiver", async () => {
    const fetcher = vi.fn(function (this: unknown) {
      expect(this).toBe(globalThis);
      return Promise.resolve(jsonResponse({ files: [] }));
    });
    vi.stubGlobal("fetch", fetcher);
    const api = new GoogleDriveApi(async () => ({ token: "fake", uid: "uid-a", expiresAt: Date.now() + 60_000 }));
    await expect(api.listArchives("folder-1")).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
