package com.segodnya.app;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.service.notification.StatusBarNotification;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class PersistentReminderDeviceTest {
    @Test public void dismissalKeepsRepeatAndSyncedCompletionCancelsIt() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String fixtureStore = "qa-persistent-" + System.nanoTime();
        Context context = new android.content.ContextWrapper(target) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences(fixtureStore, mode);
            }
        };
        assertEquals("com.segodnya.backuptest", context.getPackageName());
        SharedPreferences prefs = context.getSharedPreferences("segodnya-organizer-alarms", 0);
        JSONArray previous = new JSONArray(prefs.getString("reminders", "[]"));
        assertEquals(0, previous.length());
        String scope = prefs.getString("scope", "guest");
        String id = "qa-persistent-" + System.currentTimeMillis();
        long at = System.currentTimeMillis() + 60_000;
        JSONObject schedule = new JSONObject().put("repeat", "once").put("onceAt", at)
            .put("times", new JSONArray().put("08:00")).put("zone", "UTC")
            .put("startDate", "2026-12-13").put("alertPolicy", new JSONObject()
                .put("mode", "persistent").put("sound", false).put("vibration", false).put("repeatMinutes", 5));
        JSONObject reminder = new JSONObject().put("id", id).put("title", "QA persistent reminder")
            .put("schedule", schedule).put("enabled", true);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        assertTrue(notifications.areNotificationsEnabled());
        try {
            OrganizerAlarms.replace(context, scope, new JSONArray().put(reminder));
            OrganizerAlarms.fire(context, id, at);
            assertTrue(posted(notifications, id));
            for (int i = 0; i < 3; i++) {
                if (i == 1) notifications.cancel(id, 1);
                long queued = prefs.getLong("next:" + id, -1);
                assertTrue(queued > at);
                OrganizerAlarms.fire(context, id, queued);
                assertTrue(posted(notifications, id));
                assertEquals(queued, prefs.getLong("shown:" + id, -1));
            }
            reminder.put("occurrences", new JSONArray().put(new JSONObject().put("at", at).put("state", "done")));
            OrganizerAlarms.replace(context, scope, new JSONArray().put(reminder));
            assertEquals(-1, prefs.getLong("next:" + id, 0));
            assertFalse(posted(notifications, id));
        } finally {
            OrganizerAlarms.replace(context, scope, previous);
            notifications.cancel(id, 1);
            target.deleteSharedPreferences(fixtureStore);
        }
    }

    @Test public void systemDeliversThreeNaturalRepeats() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.segodnya.backuptest", context.getPackageName());
        assertFalse(MainActivity.isWebViewPresent());
        SharedPreferences prefs = context.getSharedPreferences("segodnya-organizer-alarms", 0);
        String saved = prefs.getString("reminders", "[]");
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        assertTrue(manager.areNotificationsEnabled());
        assertTrue(OrganizerAlarms.exact(context));
        String id = "qa-natural-" + System.currentTimeMillis();
        long at = System.currentTimeMillis() + 15_000;
        JSONObject schedule = new JSONObject().put("repeat", "once").put("onceAt", at)
            .put("times", new JSONArray().put("08:00")).put("zone", "UTC")
            .put("startDate", "2026-12-13").put("alertPolicy", new JSONObject().put("mode", "persistent")
                .put("repeatMinutes", 5).put("sound", false).put("vibration", false));
        JSONObject fixture = new JSONObject().put("id", id).put("title", "QA silent delivery").put("schedule", schedule);
        try {
            assertTrue(prefs.edit().putString("reminders", new JSONArray(saved).put(fixture).toString()).commit());
            OrganizerAlarms.schedule(context, fixture, System.currentTimeMillis());
            int repeats = Integer.parseInt(InstrumentationRegistry.getArguments().getString("naturalRepeats", "3"));
            assertTrue(repeats >= 0 && repeats <= 3);
            for (int delivery = 0; delivery <= repeats; delivery++) {
                long expected = prefs.getLong("next:" + id, -1);
                assertTrue(expected > 0);
                long deadline = expected + 360_000;
                while (prefs.getLong("shown:" + id, -1) != expected && System.currentTimeMillis() < deadline) {
                    Thread.sleep(1000);
                }
                assertEquals(expected, prefs.getLong("shown:" + id, -1));
                assertTrue(posted(manager, id));
                long fired = prefs.getLong("lastAlarmFiredAt", 0);
                long posted = prefs.getLong("lastNotificationPostedAt", 0);
                assertEquals(expected, prefs.getLong("lastAlarmScheduledAt", 0));
                assertTrue(fired >= expected && posted >= fired);
                android.util.Log.i("SegodnyaQA", "Natural reminder delivery " + delivery
                    + " scheduled=" + expected + " fired=" + fired + " posted=" + posted
                    + " systemMs=" + (fired - expected) + " appMs=" + (posted - fired));
                if (delivery == 1) manager.cancel(id, 1);
            }
        } finally {
            fixture.put("enabled", false);
            OrganizerAlarms.schedule(context, fixture, System.currentTimeMillis());
            manager.cancel(id, 1);
            SharedPreferences.Editor cleanup = prefs.edit().putString("reminders", saved);
            for (String key : new String[]{"next:", "shown:", "repeat-origin:", "repeat-due:", "repeat-plan:", "repeat-policy:", "repeat-alarm:", "action:done:", "action:snooze:"}) {
                cleanup.remove(key + id);
            }
            assertTrue(cleanup.commit());
        }
    }

    @Test public void quietHoursDeferAndRespectExplicitException() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.segodnya.backuptest", target.getPackageName());
        String store = "qa-quiet-" + System.nanoTime();
        Context context = new android.content.ContextWrapper(target) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences(store, mode);
            }
        };
        SharedPreferences prefs = context.getSharedPreferences("segodnya-organizer-alarms", 0);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        assertTrue(manager.areNotificationsEnabled());
        long at = System.currentTimeMillis() - 1_000;
        java.time.LocalTime local = java.time.LocalTime.now();
        java.time.format.DateTimeFormatter clock = java.time.format.DateTimeFormatter.ofPattern("HH:mm");
        JSONObject quiet = new JSONObject().put("enabled", true).put("start", local.minusMinutes(10).format(clock))
            .put("end", local.plusMinutes(10).format(clock));
        JSONObject policy = new JSONObject().put("mode", "persistent").put("respectQuietHours", true)
            .put("sound", false).put("vibration", false);
        JSONObject schedule = new JSONObject().put("repeat", "once").put("onceAt", at)
            .put("times", new JSONArray().put("08:00")).put("zone", "UTC")
            .put("startDate", "2026-12-13").put("alertPolicy", policy);
        String id = "qa-quiet-" + at;
        JSONObject fixture = new JSONObject().put("id", id).put("title", "QA quiet hours")
            .put("schedule", schedule).put("quietHours", quiet);
        try {
            OrganizerAlarms.replace(context, "guest", new JSONArray().put(fixture));
            OrganizerAlarms.schedule(context, fixture, at - 1);
            OrganizerAlarms.fire(context, id, at);
            assertFalse(posted(manager, id));
            assertTrue(prefs.getLong("next:" + id, -1) > at + 60_000);
            policy.put("respectQuietHours", false);
            OrganizerAlarms.replace(context, "guest", new JSONArray().put(fixture));
            OrganizerAlarms.schedule(context, fixture, at - 1);
            assertEquals(at, prefs.getLong("next:" + id, -1));
            OrganizerAlarms.fire(context, id, at);
            assertTrue(posted(manager, id));
        } finally {
            OrganizerAlarms.replace(context, "guest", new JSONArray());
            manager.cancel(id, 1);
            target.deleteSharedPreferences(store);
        }
    }

    @Test public void exposesAlarmChannelAndRespectsFullScreenPermission() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.segodnya.backuptest", target.getPackageName());
        String store = "qa-alarm-" + System.nanoTime();
        Context context = new android.content.ContextWrapper(target) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences(store, mode);
            }
        };
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        assertTrue(manager.areNotificationsEnabled());
        long at = System.currentTimeMillis() + 30_000;
        JSONObject policy = new JSONObject().put("mode", "alarm").put("sound", true).put("vibration", true);
        JSONObject schedule = new JSONObject().put("repeat", "once").put("onceAt", at)
            .put("times", new JSONArray().put("08:00")).put("zone", "UTC")
            .put("startDate", "2026-12-13").put("alertPolicy", policy);
        String id = "qa-alarm-" + at;
        JSONObject fixture = new JSONObject().put("id", id).put("title", "QA проверка будильника")
            .put("schedule", schedule);
        try {
            OrganizerAlarms.replace(context, "guest", new JSONArray().put(fixture));
            OrganizerAlarms.fire(context, id, at);
            android.app.Notification notification = null;
            for (int attempt = 0; attempt < 20 && notification == null; attempt++) {
                for (StatusBarNotification record : manager.getActiveNotifications()) {
                    if (id.equals(record.getTag())) notification = record.getNotification();
                }
                if (notification == null) Thread.sleep(100);
            }
            assertNotNull(notification);
            boolean allowed = android.os.Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent();
            assertEquals(allowed, notification.fullScreenIntent != null);
            android.app.NotificationChannel channel = manager.getNotificationChannel(notification.getChannelId());
            assertNotNull(channel);
            assertNotNull(channel.getSound());
            assertTrue(channel.shouldVibrate());
            assertArrayEquals(new long[]{0, 350, 180, 350, 180, 350}, channel.getVibrationPattern());
            android.util.Log.i("SegodnyaQA", "Alarm posted. Full-screen permission: " + allowed);
            Thread.sleep(20_000);
        } finally {
            OrganizerAlarms.replace(context, "guest", new JSONArray());
            manager.cancel(id, 1);
            target.deleteSharedPreferences(store);
        }
    }

    @Test public void snoozingReplacesTheRepeatAndCompletionCancelsIt() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.segodnya.backuptest", target.getPackageName());
        String store = "qa-actions-" + System.nanoTime();
        Context context = new android.content.ContextWrapper(target) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences(store, mode);
            }
        };
        SharedPreferences prefs = context.getSharedPreferences("segodnya-organizer-alarms", 0);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        assertTrue(manager.areNotificationsEnabled());
        long at = System.currentTimeMillis() - 1000;
        String id = "qa-actions-" + at;
        JSONObject policy = new JSONObject().put("mode", "persistent").put("repeatMinutes", 5).put("snoozeMinutes", 10)
            .put("sound", false).put("vibration", false);
        JSONObject schedule = new JSONObject().put("repeat", "once").put("onceAt", at)
            .put("times", new JSONArray().put("08:00")).put("zone", "UTC")
            .put("startDate", "2026-12-13").put("alertPolicy", policy);
        JSONObject fixture = new JSONObject().put("id", id).put("title", "QA reminder actions").put("schedule", schedule);
        try {
            OrganizerAlarms.replace(context, "guest", new JSONArray().put(fixture));
            OrganizerAlarms.schedule(context, fixture, at - 1);
            OrganizerAlarms.fire(context, id, at);
            assertTrue(posted(manager, id));
            long originalRepeat = prefs.getLong("next:" + id, -1);
            android.net.Uri snooze = actionUri(prefs, id, at, "snooze");
            assertTrue(OrganizerAlarms.queueAction(context, snooze, 10));
            long deferred = prefs.getLong("next:" + id, -1);
            assertTrue(deferred > originalRepeat);
            assertFalse(posted(manager, id));
            assertFalse(OrganizerAlarms.queueAction(context, snooze, 10));

            OrganizerAlarms.fire(context, id, deferred);
            assertTrue(posted(manager, id));
            assertTrue(OrganizerAlarms.queueAction(context, actionUri(prefs, id, at, "done"), 0));
            assertEquals(-1, prefs.getLong("next:" + id, 0));
            assertFalse(posted(manager, id));
        } finally {
            OrganizerAlarms.replace(context, "guest", new JSONArray());
            manager.cancel(id, 1);
            target.deleteSharedPreferences(store);
        }
    }

    private android.net.Uri actionUri(SharedPreferences prefs, String id, long at, String action) {
        String proof = prefs.getString("action:" + action + ":" + id, "");
        assertTrue(proof.startsWith(at + ":"));
        return new android.net.Uri.Builder().scheme("segodnya").authority("reminder").appendPath(id)
            .appendQueryParameter("scope", "guest").appendQueryParameter("at", Long.toString(at))
            .appendQueryParameter("action", action).appendQueryParameter("proof", proof.substring(proof.indexOf(':') + 1))
            .build();
    }

    private boolean posted(NotificationManager manager, String id) {
        for (StatusBarNotification notification : manager.getActiveNotifications()) {
            if (id.equals(notification.getTag())) return true;
        }
        return false;
    }
}
