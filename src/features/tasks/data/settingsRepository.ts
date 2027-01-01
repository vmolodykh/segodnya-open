import { database, type AppSettings, type NotificationPreferences } from "../../../core/database/database";

export const defaultNotificationPreferences: NotificationPreferences = {
  enabled: true, tasks: true, habits: true, focus: true,
  morning: false, morningTime: "08:00",
  evening: false, eveningTime: "20:00",
  weekly: false, weeklyDay: 6, weeklyTime: "18:00",
};

const defaults: AppSettings = {
  id: "main",
  theme: "system",
  textSize: "normal",
  notifications: defaultNotificationPreferences,
};

export const settingsRepository = {
  async get(): Promise<AppSettings> {
    const saved = await database.settings.get("main");
    return saved ? { ...defaults, ...saved, notifications: { ...defaultNotificationPreferences, ...saved.notifications } } : defaults;
  },
  async update(
    changes: Partial<Omit<AppSettings, "id">>,
  ): Promise<AppSettings> {
    const next = { ...(await this.get()), ...changes };
    await database.settings.put(next);
    return next;
  },
};
