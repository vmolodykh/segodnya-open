import { z } from "zod";

export const alertPolicySchema = z.object({
  mode: z.enum(["normal", "persistent", "alarm"]).default("normal"),
  repeatMinutes: z.number().int().min(5).max(1440).default(15),
  snoozeMinutes: z.number().int().min(5).max(1440).default(10),
  sound: z.boolean().default(true),
  vibration: z.boolean().default(true),
  respectQuietHours: z.boolean().default(true),
});

export type AlertPolicy = z.infer<typeof alertPolicySchema>;

export function readAlertPolicy(value: unknown): AlertPolicy {
  const parsed = alertPolicySchema.safeParse(value);
  return parsed.success ? parsed.data : alertPolicySchema.parse({});
}

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const quietHoursSchema = z.object({
  enabled: z.boolean().default(false),
  start: clockTime.default("23:00"),
  end: clockTime.default("07:00"),
});
