package com.segodnya.app;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class FocusPomodoroDeviceTest {
    @Test public void receiverAdvancesWithoutWebViewAndKeepsCompletedPhase() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.segodnya.backuptest", context.getPackageName());
        assertFalse(MainActivity.isWebViewPresent());
        JSONObject previous = FocusTimerReceiver.read(context);
        assertFalse(previous.has("id"));
        long start = System.currentTimeMillis() - 2_000;
        String id = "qa-pomodoro-" + start;
        JSONObject plan = new JSONObject().put("rounds", 2).put("autoBreak", true)
            .put("autoWork", true).put("short", 1).put("long", 1).put("work", 1);
        JSONObject fixture = new JSONObject().put("id", id).put("mode", "pomodoro")
            .put("phase", 0).put("started", start).put("runningSince", start).put("limit", 1000)
            .put("elapsed", 0).put("revision", 1).put("transitionBudget", 3).put("plan", plan);
        try {
            FocusTimerReceiver.write(context, fixture);
            Intent expiration = new Intent("expire").putExtra("id", id).putExtra("revision", 1L);
            new FocusTimerReceiver().onReceive(context, expiration);
            JSONObject current = FocusTimerReceiver.read(context);
            assertEquals(1, current.getInt("phase"));
            assertEquals(60_000, current.getLong("limit"));
            assertEquals(id, current.getJSONArray("completed").getJSONObject(0).getString("id"));
            new FocusTimerReceiver().onReceive(context, expiration);
            assertEquals(1, FocusTimerReceiver.read(context).getJSONArray("completed").length());
            java.util.Set<String> phaseIds = new java.util.HashSet<>();
            phaseIds.add(id);
            for (int phase = 1; phase <= 3; phase++) {
                current = FocusTimerReceiver.read(context);
                assertEquals(phase, current.getInt("phase"));
                String currentId = current.getString("id");
                assertTrue(phaseIds.add(currentId));
                current.put("runningSince", System.currentTimeMillis() - current.getLong("limit") - 100);
                FocusTimerReceiver.write(context, current);
                new FocusTimerReceiver().onReceive(context, new Intent("expire")
                    .putExtra("id", currentId).putExtra("revision", current.getLong("revision")));
            }
            JSONObject completed = FocusTimerReceiver.read(context);
            assertEquals(0, completed.getInt("transitionBudget"));
            assertTrue(completed.has("endedAt"));
            assertEquals(3, completed.getJSONArray("completed").length());
        } finally {
            FocusTimerReceiver.write(context, previous);
        }
    }

    @Test public void timerPostsCompletionWithSoundAndVibration() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.segodnya.backuptest", context.getPackageName());
        assertFalse(MainActivity.isWebViewPresent());
        JSONObject previous = FocusTimerReceiver.read(context);
        assertFalse(previous.has("id"));
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        long start = System.currentTimeMillis();
        String title = "QA проверка сигнала таймера";
        JSONObject fixture = new JSONObject().put("id", "qa-timer-signal-" + start)
            .put("mode", "timer").put("title", title).put("runningSince", start)
            .put("limit", 8_000).put("elapsed", 0).put("revision", 1)
            .put("notify", true).put("signal", true).put("vibrate", true);
        try {
            FocusTimerReceiver.write(context, fixture);
            long deadline = start + 55_000;
            while (System.currentTimeMillis() < deadline) {
                for (var active : notifications.getActiveNotifications()) {
                    var notification = active.getNotification();
                    if (!title.contentEquals(notification.extras.getCharSequence("android.title", ""))
                        || !"focus-end-sound-vibrate".equals(notification.getChannelId())) continue;
                    var channel = notifications.getNotificationChannel(notification.getChannelId());
                    assertNotNull(channel.getSound());
                    assertTrue(channel.shouldVibrate());
                    android.util.Log.i("SegodnyaQA", "Timer completion posted with sound and vibration");
                    Thread.sleep(4_000);
                    return;
                }
                Thread.sleep(200);
            }
            fail("The timer did not deliver its completion notification");
        } finally {
            for (var active : notifications.getActiveNotifications()) {
                if (title.contentEquals(active.getNotification().extras.getCharSequence("android.title", ""))) {
                    notifications.cancel(active.getTag(), active.getId());
                }
            }
            FocusTimerReceiver.write(context, previous);
        }
    }
}
