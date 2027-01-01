import { describe, expect, it } from "vitest";
import { beginExactRestore, beginRestoreRollback, canWriteAtEpoch, completeExactRestore, fenceEnvelope } from "./restoreProtocol";

describe("exact restore epoch fencing", () => {
  it("advances epochs monotonically and allows writes only in the matching phase", () => {
    const active = { epoch: 5, status: "active" as const };
    const restoring = beginExactRestore(active, "restore-a");
    expect(restoring).toEqual({ epoch: 6, status: "restoring", restoreId: "restore-a" });
    expect(canWriteAtEpoch(active, { syncEpoch: 5 })).toBe(true);
    expect(canWriteAtEpoch(active, { syncEpoch: 4 })).toBe(false);
    expect(canWriteAtEpoch(active, { syncEpoch: 6 })).toBe(false);
    expect(canWriteAtEpoch(restoring, { syncEpoch: 6, restoreId: "restore-a" })).toBe(true);
    expect(canWriteAtEpoch(restoring, { syncEpoch: 6, restoreId: "restore-b" })).toBe(false);
    expect(canWriteAtEpoch(restoring, { syncEpoch: 6 })).toBe(false);
    expect(completeExactRestore(restoring, "restore-a")).toEqual({ epoch: 6, status: "active", completedRestoreId: "restore-a" });
  });

  it("requires a new epoch and operation id for rollback", () => {
    const restoring = beginExactRestore({ epoch: 9, status: "active" }, "restore-a");
    const rollback = beginRestoreRollback(restoring, "rollback-a");
    expect(rollback).toEqual({ epoch: 11, status: "restoring", restoreId: "rollback-a", rollbackOf: "restore-a" });
    expect(canWriteAtEpoch(rollback, { syncEpoch: 10, restoreId: "restore-a" })).toBe(false);
    expect(canWriteAtEpoch(rollback, { syncEpoch: 11, restoreId: "rollback-a" })).toBe(true);
    expect(fenceEnvelope({ ok: true }, rollback)).toEqual({ ok: true, syncEpoch: 11, restoreId: "rollback-a" });
  });

  it("rejects stale or ambiguous transitions", () => {
    expect(() => beginExactRestore({ epoch: 1, status: "restoring", restoreId: "busy" }, "next")).toThrow();
    expect(() => completeExactRestore({ epoch: 2, status: "restoring", restoreId: "one" }, "two")).toThrow();
    expect(() => beginRestoreRollback({ epoch: 2, status: "active" }, "rollback")).toThrow();
  });
});
