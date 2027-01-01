import { isCalendarEvent } from "./domain";

type CalendarContext = { title: string; day: string; time: string | null };
const two = (value: number) => String(value).padStart(2, "0");
const validDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const validTime = (value: unknown): value is string => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

// A read-only projection of the same local dates shown by the calendar.
export function nextCalendarContext(items: readonly Readonly<Record<string, unknown>>[], now: Date): CalendarContext | null {
  const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const currentTime = two(now.getHours()) + ":" + two(now.getMinutes());
  let best: CalendarContext | null = null;
  let bestKey = "";
  for (const item of items) {
    if (item.deletedAt || !(item.kind === "calendarEvent" || item.kind === "assignment" && isCalendarEvent(item))) continue;
    const { startDate, endDate, startTime, allDay } = item;
    if (!validDay(startDate)) continue;
    const end = validDay(endDate) ? endDate : startDate;
    if (end < today) continue;
    const title = String(item.title || "").trim();
    if (!title) continue;
    const day = startDate < today ? today : startDate;
    const time = allDay === true ? null : validTime(startTime) ? startTime : undefined;
    if (time === undefined || time !== null && (startDate < today || day === today && time < currentTime)) continue;
    const key = day + " " + (time ?? "") + " " + String(item.id || "");
    if (!best || key < bestKey) { best = { title, day, time }; bestKey = key; }
  }
  return best;
}
