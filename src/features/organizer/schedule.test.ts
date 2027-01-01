import { describe, expect, it } from "vitest";
import { calendarEventReminders, nextOccurrences, reminderTomorrow, wallTimeInstants } from "./schedule";
const base = { repeat: "daily", startDate: "2026-01-01", times: ["08:00", "18:00"], zone: "Asia/Novosibirsk", days: [], monthDay: 31, intervalDays: 1 };
describe("reminder calendar", () => {
  it("uses the reminder time zone across midnight and daylight saving", () => {
    expect(reminderTomorrow(Date.parse("2026-11-19T17:59:45Z"), "Asia/Novosibirsk")).toBe(Date.parse("2026-11-20T17:59:00Z"));
    expect(reminderTomorrow(Date.parse("2026-03-07T07:30:00Z"), "America/New_York")).toBe(Date.parse("2026-03-08T07:00:00Z"));
  });
  it("projects multiple event offsets as stable one-time schedules and keeps all-day reminders at 09:00", () => {
    const timed = calendarEventReminders({ id: "event-a", title: "Meeting", startDate: "2026-11-20", startTime: "21:00", zone: "Asia/Novosibirsk", reminderOffsetsMinutes: [1440, 120, 15, 15] });
    expect(timed).toHaveLength(3);
    expect(timed.map(item => item.schedule.startDate + " " + item.schedule.times[0])).toEqual(["2026-11-20 20:45", "2026-11-20 19:00", "2026-11-19 21:00"]);
    const allDay = calendarEventReminders({ id: "event-b", startDate: "2026-11-20", allDay: true, zone: "UTC", reminderOffsetsMinutes: [0] });
    expect(allDay[0].schedule.times).toEqual(["09:00"]);
    expect(calendarEventReminders({ id: "event-c", startDate: "2026-11-20", deletedAt: 10, reminderOffsetsMinutes: [15] })).toEqual([]);
  });
  it("keeps calendar reminder offsets on the correct instant across DST boundaries", () => {
    const reminder = calendarEventReminders({ id: "dst", startDate: "2026-03-08", startTime: "03:00", zone: "America/New_York", reminderOffsetsMinutes: [30] })[0];
    expect(reminder.schedule.startDate + " " + reminder.schedule.times[0]).toBe("2026-03-08 01:30");
    expect(reminder.schedule.onceAt).toBe(Date.parse("2026-03-08T06:30:00.000Z"));
    expect(nextOccurrences(reminder.schedule, Date.parse("2026-03-08T06:29:59.999Z"))).toEqual([Date.parse("2026-03-08T06:30:00.000Z")]);
    const fold = calendarEventReminders({ id: "fold", startDate: "2026-11-01", startTime: "02:30", zone: "America/New_York", reminderOffsetsMinutes: [60] })[0];
    expect(fold.schedule.onceAt).toBe(Date.parse("2026-11-01T06:30:00.000Z"));
    expect(nextOccurrences(fold.schedule, Date.parse("2026-11-01T06:29:59.999Z"))).toEqual([Date.parse("2026-11-01T06:30:00.000Z")]);
  });
  it("delivers both daily local times and skips missed occurrences", () => {
    expect(nextOccurrences(base, Date.parse("2026-02-01T02:00:00Z"), 2).map((at) => new Date(at).toISOString()))
      .toEqual(["2026-02-01T11:00:00.000Z", "2026-02-02T01:00:00.000Z"]);
  });
  it("clamps day 31 to the last day of February", () => {
    expect(new Date(nextOccurrences({ ...base, repeat: "monthly", times: ["08:00"] }, Date.parse("2026-02-01T00:00:00Z"))[0]).toISOString()).toBe("2026-02-28T01:00:00.000Z");
  });
  it("handles DST gaps and repeated wall times without duplicates", () => {
    expect(wallTimeInstants("2026-03-08", "02:30", "America/New_York")).toEqual([]);
    expect(wallTimeInstants("2026-11-01", "01:30", "America/New_York")).toHaveLength(1);
  });
  it("handles weekly selected days and one-time dates", () => {
    const weekly = nextOccurrences({ ...base, repeat: "weekly", days: [1], times: ["08:00"] }, Date.parse("2026-02-01T00:00:00Z"), 2);
    expect(weekly.map((at) => new Date(at).toISOString())).toEqual(["2026-02-02T01:00:00.000Z", "2026-02-09T01:00:00.000Z"]);
    expect(nextOccurrences({ ...base, repeat: "once" }, Date.parse("2026-02-01T00:00:00Z"))).toEqual([]);
  });
  it("rejects invalid dates and unsupported zones", () => {
    expect(() => nextOccurrences({ ...base, startDate: "2026-02-30" }, Date.now())).toThrow();
    expect(() => nextOccurrences({ ...base, zone: "Mars/Test" }, Date.now())).toThrow();
  });
});
