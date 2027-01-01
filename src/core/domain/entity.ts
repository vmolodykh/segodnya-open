export type SyncMetadata = {
  userId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  version: number;
  deviceId: string | null;
};

export type SyncableEntity = SyncMetadata & { id: string };

export type LocalDateKey = `${number}-${number}-${number}`;

export type EntityKind =
  | "task"
  | "taskStep"
  | "habit"
  | "habitEntry"
  | "focusSession"
  | "project"
  | "goal"
  | "area"
  | "dailyPlan"
  | "weeklyPlan"
  | "weeklyOutcome"
  | "review"
  | "reminder";
