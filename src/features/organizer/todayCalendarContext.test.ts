import { describe, expect, it } from "vitest";
import type { OrganizerEntity } from "./domain";
import { nextCalendarContext } from "./todayCalendarContext";

const event = (id: string, startDate: string, startTime = "10:00", rest: Record<string, unknown> = {}): OrganizerEntity =>
  ({ id, kind: "assignment", organizerFeature: "calendarEvent", title: id, startDate, endDate: startDate, startTime, endTime: "13:00", ...rest });

describe("today calendar context", () => {
  const now = new Date(2031, 0, 23, 12, 0);
  it("picks the next timed event and excludes past, deleted and foreign entries", () => {
    expect(nextCalendarContext([
      event("раньше", "2031-01-23", "09:30"),
      event("снаружи", "2031-01-23", "12:01", { organizerFeature: "habit" }),
      event("удалено", "2031-01-23", "12:05", { deletedAt: 123 }),
      event("завтра", "2031-01-24", "09:00"),
      event("сегодня", "2031-01-23", "13:00"),
    ], now)).toMatchObject({ title: "сегодня", day: "2031-01-23", time: "13:00" });
  });
  it("labels a multi-day all-day event as today, not its past starting date", () => {
    expect(nextCalendarContext([event("Отпуск", "2031-01-21", "", { allDay: true, endDate: "2031-01-24" })], now))
      .toEqual({ title: "Отпуск", day: "2031-01-23", time: null });
  });
  it("returns null for a finished or incomplete event and handles the legacy calendar kind", () => {
    expect(nextCalendarContext([event("старое", "2031-01-22"), event("ошибка", "2031-01-24", "99:99")], now)).toBeNull();
    expect(nextCalendarContext([event("старый формат", "2031-01-25", "08:00", { kind: "calendarEvent", organizerFeature: undefined })], now))
      .toMatchObject({ title: "старый формат", time: "08:00" });
  });
});
