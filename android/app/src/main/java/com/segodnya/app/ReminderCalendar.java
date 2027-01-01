package com.segodnya.app;

import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.HashSet;
import java.util.Set;
import java.util.TimeZone;

/** Calendar-only recurrence calculation, independent of WebView and Android UI lifetime. */
public final class ReminderCalendar {
    public static long onceAt(long at, long after) { return at > after ? at : -1; }
    private static final long DAY = 86_400_000L;
    private static Calendar utc(int year, int month, int day, int hour, int minute) {
        Calendar value = new GregorianCalendar(TimeZone.getTimeZone("UTC"));
        value.setLenient(false); value.clear(); value.set(year, month - 1, day, hour, minute, 0);
        value.getTimeInMillis(); return value;
    }
    private static long wall(int year, int month, int day, int hour, int minute, TimeZone zone) {
        long nominal = utc(year, month, day, hour, minute).getTimeInMillis();
        Set<Integer> offsets = new HashSet<>();
        for (int delta : new int[]{-36, -12, 0, 12, 36}) offsets.add(zone.getOffset(nominal + delta * 3_600_000L));
        long best = Long.MAX_VALUE;
        for (int offset : offsets) {
            long candidate = nominal - offset;
            Calendar local = new GregorianCalendar(zone); local.setTimeInMillis(candidate);
            if (local.get(Calendar.YEAR) == year && local.get(Calendar.MONTH) + 1 == month
                && local.get(Calendar.DAY_OF_MONTH) == day && local.get(Calendar.HOUR_OF_DAY) == hour
                && local.get(Calendar.MINUTE) == minute) best = Math.min(best, candidate);
        }
        return best == Long.MAX_VALUE ? -1 : best;
    }
    public static long next(String repeat, String startDate, String[] times, String zoneId,
                            int[] days, int monthDay, int intervalDays, long after) {
        if (!startDate.matches("\\d{4}-\\d{2}-\\d{2}") || times.length < 1 || times.length > 12) throw new IllegalArgumentException("Неверное расписание");
        boolean knownZone = false;
        for (String id : TimeZone.getAvailableIDs()) if (id.equals(zoneId)) { knownZone = true; break; }
        if (!knownZone) throw new IllegalArgumentException("Неизвестный часовой пояс");
        String[] parts = startDate.split("-"); int sy = Integer.parseInt(parts[0]), sm = Integer.parseInt(parts[1]), sd = Integer.parseInt(parts[2]);
        long start = utc(sy, sm, sd, 0, 0).getTimeInMillis();
        TimeZone zone = TimeZone.getTimeZone(zoneId);
        Calendar current = new GregorianCalendar(zone); current.setTimeInMillis(after);
        Calendar date = utc(current.get(Calendar.YEAR), current.get(Calendar.MONTH) + 1, current.get(Calendar.DAY_OF_MONTH), 0, 0);
        for (int offset = 0; offset <= 366 * 5; offset++, date.add(Calendar.DAY_OF_MONTH, 1)) {
            long ordinal = date.getTimeInMillis(); if (ordinal < start) continue;
            int year = date.get(Calendar.YEAR), month = date.get(Calendar.MONTH) + 1, day = date.get(Calendar.DAY_OF_MONTH);
            int weekday = date.get(Calendar.DAY_OF_WEEK) - 1, last = date.getActualMaximum(Calendar.DAY_OF_MONTH);
            long difference = (ordinal - start) / DAY;
            boolean chosenDay = false; for (int value : days) if (value == weekday) chosenDay = true;
            boolean matches;
            switch (repeat) {
                case "once": matches = ordinal == start; break;
                case "daily": matches = true; break;
                case "weekdays": matches = weekday > 0 && weekday < 6; break;
                case "weekly": matches = chosenDay; break;
                case "biweekly": matches = chosenDay && (difference / 7) % 2 == 0; break;
                case "monthly": matches = day == Math.min(monthDay, last); break;
                case "yearly": matches = month == sm && day == Math.min(sd, last); break;
                case "interval": matches = intervalDays > 0 && difference % intervalDays == 0; break;
                default: throw new IllegalArgumentException("Неизвестное повторение");
            }
            if (!matches) continue;
            long best = Long.MAX_VALUE;
            for (String time : times) {
                if (!time.matches("([01]\\d|2[0-3]):[0-5]\\d")) throw new IllegalArgumentException("Неверное время");
                String[] hm = time.split(":");
                long at = wall(year, month, day, Integer.parseInt(hm[0]), Integer.parseInt(hm[1]), zone);
                if (at > after) best = Math.min(best, at);
            }
            if (best != Long.MAX_VALUE) return best;
        }
        return -1;
    }
}
