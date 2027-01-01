import { describe, expect, it } from "vitest";
import { mergeConcurrentRecord, sameSyncContent } from "./mergeConcurrentRecord";

const metadata = { id: "a", userId: "u", deviceId: "d", createdAt: "1", updatedAt: "2", deletedAt: null, version: 1 };

describe("three-way sync merge", () => {
  it("keeps non-overlapping edits from both devices", () => {
    const base = { ...metadata, title: "Исходное", note: "" };
    const result = mergeConcurrentRecord(base, { ...base, title: "Новое название" }, { ...base, note: "Подробность", updatedAt: "3", version: 2 });
    expect(result.conflicts).toEqual([]);
    expect(result.merged).toMatchObject({ title: "Новое название", note: "Подробность", version: 3 });
  });

  it("reports same-field edits instead of dropping either value", () => {
    const base = { ...metadata, title: "Исходное" };
    const result = mergeConcurrentRecord(base, { ...base, title: "Локальное" }, { ...base, title: "Облачное", version: 2 });
    expect(result.merged).toBeNull();
    expect(result.conflicts).toEqual(["title"]);
  });

  it("treats delete and restore as edits to the same field", () => {
    const base = { ...metadata, deletedAt: "1" };
    const result = mergeConcurrentRecord(base, { ...base, deletedAt: null }, { ...base, deletedAt: "3" });
    expect(result.conflicts).toEqual(["deletedAt"]);
  });

  it("recognizes already synchronized content despite transport metadata", () => {
    expect(sameSyncContent({ ...metadata, title: "То же" }, { ...metadata, version: 4, updatedAt: "9", title: "То же" })).toBe(true);
  });
});
