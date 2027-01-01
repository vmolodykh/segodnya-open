import { database } from "../../../core/database/database";
import type { Review } from "../../planning/domain/planning";
import { persistSyncable } from "../../../core/sync/localMutation";

export const reviewRepository = {
  all: () => database.reviews.toArray(),
  get: (type: Review["type"], periodKey: string) => database.reviews.where("[type+periodKey]").equals([type, periodKey]).first(),
  async save(type: Review["type"], periodKey: string, note: string): Promise<Review> {
    const existing = await database.reviews.where("[type+periodKey]").equals([type, periodKey]).first();
    const now = new Date().toISOString();
    const review: Review = { id: existing?.id ?? crypto.randomUUID(), userId: null, deviceId: null, createdAt: existing?.createdAt ?? now, updatedAt: now, deletedAt: null, version: (existing?.version ?? 0) + 1, type, periodKey, note, completedAt: now };
    await persistSyncable(database.reviews, "review", review, existing ? "UPDATE" : "CREATE"); return review;
  },
};
