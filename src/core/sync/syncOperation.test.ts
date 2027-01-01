import { afterEach, describe, expect, it } from "vitest";
import { database } from "../database/database";
import { nextSyncRetryAt, queueSyncOperation, syncOperationReady, syncRetryDelayMs } from "./syncOperation";

afterEach(async () => {
  await database.syncOperations.clear();
});

describe("sync outbox retry policy", () => {
  it("backs off exponentially and caps the delay", () => {
    expect(syncRetryDelayMs(1)).toBe(30_000);
    expect(syncRetryDelayMs(2)).toBe(60_000);
    expect(syncRetryDelayMs(3)).toBe(120_000);
    expect(syncRetryDelayMs(20)).toBe(15 * 60_000);
  });

  it("does not retry before nextRetryAt and never auto-retries a conflict", () => {
    const operation = {
      id: "task:1", entityType: "task" as const, entityId: "1", operation: "UPDATE" as const,
      payloadVersion: 2, queuedAt: "2026-10-03T00:00:00.000Z", retryCount: 1,
      lastError: "network", nextRetryAt: "2026-10-03T00:01:00.000Z",
    };
    expect(syncOperationReady(operation, Date.parse("2026-10-03T00:00:59.000Z"))).toBe(false);
    expect(syncOperationReady(operation, Date.parse("2026-10-03T00:01:00.000Z"))).toBe(true);
    expect(syncOperationReady({ ...operation, conflict: { local: {}, remote: {}, fields: ["title"] } }, Date.parse("2026-10-03T01:00:00.000Z"))).toBe(false);
  });

  it("formats the next retry from the supplied clock", () => {
    expect(nextSyncRetryAt(2, Date.parse("2026-10-03T00:00:00.000Z"))).toBe("2026-10-03T00:01:00.000Z");
  });

  it("a new local edit resets a previous transport backoff", async () => {
    await database.syncOperations.put({
      id: "task:1", entityType: "task", entityId: "1", operation: "UPDATE", payloadVersion: 1,
      queuedAt: "2026-10-03T00:00:00.000Z", retryCount: 4, lastError: "network",
      lastAttemptAt: "2026-10-03T00:00:00.000Z", nextRetryAt: "2026-10-03T00:08:00.000Z",
    });
    await queueSyncOperation({ id: "1", version: 2, updatedAt: "2026-10-03T00:00:30.000Z" }, "task", "UPDATE", {});
    expect(await database.syncOperations.get("task:1")).toMatchObject({ retryCount: 0, lastError: null, nextRetryAt: null, payloadVersion: 2 });
  });
});
