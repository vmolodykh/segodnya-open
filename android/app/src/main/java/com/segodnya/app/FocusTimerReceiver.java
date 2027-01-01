package com.segodnya.app;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.net.Uri;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONException;
import org.json.JSONArray;
import org.json.JSONObject;

public final class FocusTimerReceiver extends BroadcastReceiver {
    private static final int ACTIVE = 91856902;
    private static final int DONE = 91856903;

    static JSONObject read(Context context) {
        try {
            return new JSONObject(context.getSharedPreferences("focus-timer", 0).getString("state", "{}"));
        } catch (JSONException error) {
            return new JSONObject();
        }
    }

    static void write(Context context, JSONObject state) {
        if (!context.getSharedPreferences("focus-timer", 0).edit().putString("state", state.toString()).commit()) {
            throw new IllegalStateException("Focus timer state could not be saved");
        }
        display(context, state);
    }

    private static PendingIntent intent(Context context, String action, JSONObject state, int request) {
        Intent intent = new Intent(context, FocusTimerReceiver.class).setAction(action)
            .putExtra("id", state.optString("id")).putExtra("revision", state.optLong("revision"));
        if (!"expire".equals(action)) intent.setData(Uri.parse("segodnya-focus:" + state.optString("id") + "/" + state.optLong("revision")));
        return PendingIntent.getBroadcast(context, request, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void display(Context context, JSONObject state) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent deadline = intent(context, "expire", state, DONE);
        alarms.cancel(deadline);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        notifications.cancel(ACTIVE);
        if (!state.has("id") || state.has("endedAt")) return;

        long now = System.currentTimeMillis();
        long since = state.optLong("runningSince", -1);
        long limit = state.optLong("limit", -1);
        long elapsed = state.optLong("elapsed");
        if (since >= 0 && limit >= 0) {
            long at = Math.max(now, since + limit - elapsed);
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
                try { alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, deadline); }
                catch (SecurityException ignored) { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, deadline); }
            } else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, deadline);
        }
        if (!state.optBoolean("notify") || !NotificationManagerCompat.from(context).areNotificationsEnabled()) return;
        channels(context, state);
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, "focus-active")
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(state.optString("title", "Фокус"))
            .setContentText(since < 0 ? "Пауза · " + elapsed / 1000 + " с" : state.optString("label", "Фокус"))
            .setOnlyAlertOnce(true).setSilent(true).setOngoing(true)
            .addAction(0, since < 0 ? "Продолжить" : "Пауза", intent(context, "toggle", state, ACTIVE))
            .addAction(0, "Завершить и сохранить", intent(context, "stop", state, ACTIVE + 10));
        if (since >= 0 && (limit < 0 || Build.VERSION.SDK_INT >= 24)) {
            notification.setWhen(limit < 0 ? since - elapsed : since + limit - elapsed)
                .setUsesChronometer(true).setChronometerCountDown(limit >= 0);
        }
        notifications.notify(ACTIVE, notification.build());
    }

    private static String channels(Context context, JSONObject state) {
        boolean sound = state.optBoolean("signal"), vibrate = state.optBoolean("vibrate");
        String id = "focus-end-" + (sound ? "sound" : "silent") + (vibrate ? "-vibrate" : "");
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel("focus-active", "Активный таймер", NotificationManager.IMPORTANCE_LOW));
            NotificationChannel end = new NotificationChannel(id, "Завершение таймера", NotificationManager.IMPORTANCE_DEFAULT);
            if (!sound) end.setSound(null, null);
            end.enableVibration(vibrate);
            manager.createNotificationChannel(end);
        }
        return id;
    }

    static JSONObject advancePomodoro(JSONObject completed, long now) throws JSONException {
        JSONObject plan = completed.optJSONObject("plan");
        int budget = completed.optInt("transitionBudget");
        if (!"pomodoro".equals(completed.optString("mode")) || plan == null
                || budget <= 0 || now - completed.optLong("endedAt") > 60_000L) return completed;
        int rounds = plan.optInt("rounds");
        int phase = completed.optInt("phase", -1);
        if (rounds < 1 || rounds > 24 || phase < 0 || phase >= rounds * 2) return completed;
        int nextPhase = (phase + 1) % (rounds * 2);
        boolean work = nextPhase % 2 == 0;
        if (!plan.optBoolean(work ? "autoWork" : "autoBreak")) return completed;
        int minutes = plan.optInt(work ? "work" : nextPhase == rounds * 2 - 1 ? "long" : "short");
        if (minutes < 1 || minutes > 1440) return completed;

        JSONArray history = completed.optJSONArray("completed");
        if (history == null) history = new JSONArray();
        JSONObject entry = new JSONObject(completed.toString());
        entry.remove("completed");
        history.put(entry);

        JSONObject next = new JSONObject(entry.toString());
        next.remove("endedAt");
        next.remove("natural");
        next.remove("discard");
        next.remove("habitDay");
        next.put("id", java.util.UUID.randomUUID().toString());
        next.put("phase", nextPhase);
        next.put("started", now);
        next.put("runningSince", now);
        next.put("elapsed", 0);
        next.put("limit", minutes * 60_000L);
        next.put("label", work ? "Концентрация" : nextPhase == rounds * 2 - 1 ? "Длительный перерыв" : "Короткий перерыв");
        next.put("transitionBudget", budget - 1);
        next.put("completed", history);
        return next;
    }

    @Override public void onReceive(Context context, Intent intent) {
        JSONObject state = read(context);
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            display(context, state);
            return;
        }
        if (!state.has("id") || state.has("endedAt") || !state.optString("id").equals(intent.getStringExtra("id"))
                || state.optLong("revision") != intent.getLongExtra("revision", -1)) return;
        long now = System.currentTimeMillis();
        long since = state.optLong("runningSince", -1), limit = state.optLong("limit", -1);
        FocusTimerState next = FocusTimerState.apply(action, since, state.optLong("elapsed"), limit, now);
        if (next == null) {
            if ("expire".equals(action)) display(context, state);
            return;
        }
        try {
            if (next.endedAt >= 0) {
                state.put("endedAt", next.endedAt);
                state.put("natural", next.natural);
                state.put("discard", next.discard);
            } else {
                state.put("elapsed", next.elapsed);
                state.put("runningSince", next.runningSince < 0 ? JSONObject.NULL : next.runningSince);
            }
            state.put("revision", state.optLong("revision") + 1);
            write(context, next.natural ? advancePomodoro(state, now) : state);
            if (next.natural && state.optBoolean("notify") && NotificationManagerCompat.from(context).areNotificationsEnabled()) {
                NotificationCompat.Builder end = new NotificationCompat.Builder(context, channels(context, state))
                    .setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(state.optString("title", "Фокус"))
                    .setContentText("Время вышло").setAutoCancel(true)
                    .setDefaults((state.optBoolean("signal") ? NotificationCompat.DEFAULT_SOUND : 0)
                        | (state.optBoolean("vibrate") ? NotificationCompat.DEFAULT_VIBRATE : 0));
                context.getSystemService(NotificationManager.class).notify(DONE, end.build());
            }
        } catch (JSONException | IllegalStateException ignored) {
            // A failed update leaves the last durable state available to the WebView.
        }
    }
}
