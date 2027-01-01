package com.segodnya.app;
import org.junit.Test;
import static org.junit.Assert.*;

public class ReminderCalendarTest {
    @Test public void absoluteCalendarReminderOnlyReturnsWhenFuture() {
        long at = java.time.Instant.parse("2026-03-08T06:30:00Z").toEpochMilli();
        assertEquals(at, ReminderCalendar.onceAt(at, at - 1));
        assertEquals(-1, ReminderCalendar.onceAt(at, at));
        assertEquals(-1, ReminderCalendar.onceAt(at, at + 1));
    }
    @Test public void twiceDailyLocalTime() {
        assertEquals(java.time.Instant.parse("2026-02-01T11:00:00Z").toEpochMilli(), ReminderCalendar.next("daily", "2026-01-01", new String[]{"08:00", "18:00"}, "Asia/Novosibirsk", new int[]{}, 1, 1, java.time.Instant.parse("2026-02-01T02:00:00Z").toEpochMilli()));
    }
    @Test public void noFutureOnceAfterItsDate() {
        assertEquals(-1, ReminderCalendar.next("once", "2026-01-01", new String[]{"08:00"}, "Asia/Novosibirsk", new int[]{}, 1, 1, 1800000000000L));
    }
    @Test public void monthlyClampsAndDstGapSkips() {
        assertEquals(java.time.Instant.parse("2026-02-28T01:00:00Z").toEpochMilli(), ReminderCalendar.next("monthly", "2026-01-01", new String[]{"08:00"}, "Asia/Novosibirsk", new int[]{}, 31, 1, java.time.Instant.parse("2026-02-01T00:00:00Z").toEpochMilli()));
        assertEquals(java.time.Instant.parse("2026-03-09T06:30:00Z").toEpochMilli(), ReminderCalendar.next("daily", "2026-01-01", new String[]{"02:30"}, "America/New_York", new int[]{}, 1, 1, java.time.Instant.parse("2026-03-08T00:00:00Z").toEpochMilli()));
    }
}
