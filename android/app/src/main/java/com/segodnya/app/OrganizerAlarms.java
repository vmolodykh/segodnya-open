package com.segodnya.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONArray;
import org.json.JSONObject;

public final class OrganizerAlarms {
    private static final String PREFS = "segodnya-organizer-alarms";
    private static final String CHANNEL = "segodnya-organizer-reminders";
    private static SharedPreferences preferences(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private static JSONArray stored(Context context) {
        try { return new JSONArray(preferences(context).getString("reminders", "[]")); }
        catch (Exception error) { return new JSONArray(); }
    }
    private static PendingIntent alarmIntent(Context context, String id, long at) {
        Intent intent = new Intent(context, OrganizerAlarmReceiver.class).setAction("com.segodnya.app.ORGANIZER_ALARM")
            .setData(Uri.parse("segodnya://alarm/" + Uri.encode(id))).putExtra("reminderId", id).putExtra("at", at);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    public static boolean exact(Context context) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms();
    }
    public static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }
    public static synchronized JSONObject diagnostics(Context context) {
        ensureChannel(context);
        JSONArray reminders = stored(context); long now = System.currentTimeMillis(), nearest = -1; int scheduled = 0;
        SharedPreferences prefs = preferences(context);
        for (int index = 0; index < reminders.length(); index++) {
            String id = reminders.optJSONObject(index) == null ? "" : reminders.optJSONObject(index).optString("id", "");
            long at = prefs.getLong("next:" + id, -1);
            if (at > now) { scheduled++; if (nearest < 0 || at < nearest) nearest = at; }
        }
        JSONObject result = new JSONObject();
        try {
            result.put("notificationsAllowed", allowed(context)); result.put("exactAlarmsAllowed", exact(context));
            result.put("scheduledCount", scheduled); result.put("nextAlarmAt", nearest);
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            boolean channelExists = Build.VERSION.SDK_INT < 26 || manager.getNotificationChannel(CHANNEL) != null;
            int channelImportance = Build.VERSION.SDK_INT < 26 ? NotificationManager.IMPORTANCE_DEFAULT
                : channelExists ? manager.getNotificationChannel(CHANNEL).getImportance() : NotificationManager.IMPORTANCE_UNSPECIFIED;
            result.put("appNotificationsEnabled", NotificationManagerCompat.from(context).areNotificationsEnabled());
            result.put("notificationChannelExists", channelExists); result.put("notificationChannelImportance", channelImportance);
            result.put("scheduleErrorCount", prefs.getInt("scheduleErrorCount", 0));
            result.put("scheduleAttemptCount", prefs.getInt("scheduleAttemptCount", 0));
            result.put("lastScheduleFailureReason", prefs.getString("lastScheduleFailureReason", ""));
            result.put("lastAlarmScheduledAt", prefs.getLong("lastAlarmScheduledAt", 0));
            result.put("lastAlarmFiredAt", prefs.getLong("lastAlarmFiredAt", 0));
            result.put("lastNotificationPostedAt", prefs.getLong("lastNotificationPostedAt", 0));
            result.put("lastNotificationResult", prefs.getString("lastNotificationResult", ""));
        } catch (Exception ignored) { }
        return result;
    }
    public static synchronized void replace(Context context, String scope, JSONArray reminders) throws Exception {
        ensureChannel(context);
        // Validate every schedule before changing persisted alarms.
        for (int index = 0; index < reminders.length(); index++) next(reminders.getJSONObject(index), System.currentTimeMillis());
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        JSONArray old = stored(context);
        SharedPreferences prefs = preferences(context);
        boolean sameScope = scope.equals(prefs.getString("scope", "guest"));
        java.util.Map<String, JSONObject> incoming = new java.util.HashMap<>();
        for (int i = 0; i < reminders.length(); i++) {
            JSONObject item = reminders.getJSONObject(i);
            incoming.put(item.getString("id"), item);
        }
        for (int index = 0; index < old.length(); index++) {
            JSONObject item = old.getJSONObject(index); manager.cancel(alarmIntent(context, item.getString("id"), 0));
            String id = item.getString("id");
            JSONObject updated = incoming.get(id);
            if (!sameScope || updated == null || !updated.optBoolean("enabled", true)
                || !fingerprint(item).equals(fingerprint(updated))
                || occurrenceDone(updated, prefs.getLong("repeat-origin:" + id, -1))) {
                prefs.edit().remove("repeat-origin:" + id).remove("repeat-due:" + id)
                    .remove("repeat-policy:" + id).remove("repeat-alarm:" + id)
                    .remove("action:done:" + id).remove("action:snooze:" + id).apply();
                dismissOccurrence(context, id);
            }
        }
        if (!preferences(context).edit().putString("scope", scope).putString("reminders", reminders.toString()).commit()) throw new Exception("Не удалось сохранить расписания");
        preferences(context).edit().putInt("scheduleErrorCount", 0).putInt("scheduleAttemptCount", 0)
            .putString("lastScheduleFailureReason", "").putString("lastNotificationResult", "schedule_updated").apply();
        rescheduleAll(context);
    }
    public static synchronized void rescheduleAll(Context context) {
        JSONArray reminders = stored(context);
        for (int index = 0; index < reminders.length(); index++) {
            try { schedule(context, reminders.getJSONObject(index), System.currentTimeMillis()); }
            catch (Exception error) {
                SharedPreferences prefs = preferences(context);
                String reason = error instanceof SecurityException ? "exact_alarm_permission_denied"
                    : error instanceof IllegalStateException ? "alarm_manager_rejected_schedule" : "schedule_failed";
                prefs.edit().putInt("scheduleErrorCount", prefs.getInt("scheduleErrorCount", 0) + 1)
                    .putString("lastScheduleFailureReason", reason).apply();
            }
        }
    }
    static synchronized void recoverAlarms(Context context) {
        JSONArray reminders = stored(context);
        SharedPreferences prefs = preferences(context);
        long now = System.currentTimeMillis();
        for (int i = 0; i < reminders.length(); i++) {
            JSONObject reminder = reminders.optJSONObject(i);
            if (reminder == null) continue;
            String id = reminder.optString("id");
            long due = prefs.getLong("next:" + id, -1);
            if (due <= 0 || due > now || now - due >= 6 * 3_600_000L
                || prefs.getLong("shown:" + id, -1) == due) continue;
            try {
                JSONObject effective = withQueuedActions(context, reminder);
                boolean repeating = prefs.getLong("repeat-alarm:" + id, -1) == due;
                if (repeating ? pendingRepeat(prefs, effective, now) > 0 : next(effective, due - 1) == due) {
                    fire(context, id, due);
                }
            } catch (Exception invalidSchedule) {
                prefs.edit().putString("lastScheduleFailureReason", "invalid_boot_schedule").apply();
            }
        }
        rescheduleAll(context);
    }
    static long next(JSONObject reminder, long after) throws Exception {
        if (!reminder.optBoolean("enabled", true) || reminder.optLong("deletedAt", 0) > 0) return -1;
        JSONObject schedule = reminder.getJSONObject("schedule");
        JSONArray ts = schedule.getJSONArray("times"), ds = schedule.optJSONArray("days");
        String[] times = new String[ts.length()]; for (int i = 0; i < ts.length(); i++) times[i] = ts.getString(i);
        int[] days = new int[ds == null ? 0 : ds.length()]; for (int i = 0; i < days.length; i++) days[i] = ds.getInt(i);
        JSONArray occurrences = reminder.optJSONArray("occurrences");
        long cursor = after, base = -1;
        for (int attempt = 0; attempt < 1000; attempt++) {
            base = "once".equals(schedule.getString("repeat")) && schedule.has("onceAt")
                ? ReminderCalendar.onceAt(schedule.optLong("onceAt", -1), cursor)
                : ReminderCalendar.next(schedule.getString("repeat"), schedule.getString("startDate"), times,
                    schedule.getString("zone"), days, schedule.optInt("monthDay", 1), schedule.optInt("intervalDays", 1), cursor);
            boolean skip = false;
            if (occurrences != null) for (int i = 0; i < occurrences.length(); i++) {
                JSONObject occurrence = occurrences.getJSONObject(i);
                if (occurrence.optLong("at") == base) { skip = true; break; }
            }
            if (!skip || base < 0) break;
            cursor = base;
        }
        if (occurrences != null) for (int i = 0; i < occurrences.length(); i++) {
            JSONObject occurrence = occurrences.getJSONObject(i);
            long snoozed = occurrence.optLong("snoozeUntil", 0);
            if ("snoozed".equals(occurrence.optString("state")) && snoozed > after && (base < 0 || snoozed < base)) base = snoozed;
        }
        return base;
    }
    static void schedule(Context context, JSONObject reminder, long after) throws Exception {
        String id = reminder.getString("id");
        JSONObject effective = withQueuedActions(context, reminder);
        long at = next(effective, after);
        SharedPreferences prefs = preferences(context);
        long repeat = pendingRepeat(prefs, effective, after);
        if (repeat > 0 && (at < 0 || repeat < at)) at = repeat;
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent intent = alarmIntent(context, id, at); manager.cancel(intent);
        prefs.edit().putInt("scheduleAttemptCount", prefs.getInt("scheduleAttemptCount", 0) + 1).apply();
        if (at < 0) { prefs.edit().putLong("next:" + id, -1).apply(); return; }
        if (!allowed(context)) {
            prefs.edit().putLong("next:" + id, -1).putString("lastScheduleFailureReason", "notifications_permission_denied").apply(); return;
        }
        ensureChannel(context);
        try {
            if (!exact(context)) {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
            } else {
                JSONObject policy = reminder.getJSONObject("schedule").optJSONObject("alertPolicy");
                if (policy != null && "alarm".equals(policy.optString("mode"))) {
                    Intent open = new Intent(context, MainActivity.class).setAction(Intent.ACTION_VIEW)
                        .setData(Uri.parse("segodnya://reminder/" + Uri.encode(id)));
                    PendingIntent show = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE);
                    manager.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), intent);
                } else {
                    manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
                }
            }
        } catch (SecurityException revoked) {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
        }
        prefs.edit().putLong("next:" + id, at).putLong("repeat-alarm:" + id, at == repeat ? at : -1).putString("lastScheduleFailureReason", "").apply();
    }
    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager notifications = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Напоминания", NotificationManager.IMPORTANCE_HIGH));
        }
    }
    private static long[] vibrationPattern(boolean alarm) {
        return alarm ? new long[]{0, 350, 180, 350, 180, 350} : new long[]{0, 300, 150, 300};
    }

    private static String deliveryChannel(Context context, JSONObject policy) {
        if (policy == null || "normal".equals(policy.optString("mode"))) return CHANNEL;
        boolean sound = policy.optBoolean("sound", true);
        boolean vibration = policy.optBoolean("vibration", true);
        boolean alarm = "alarm".equals(policy.optString("mode"));
        String id = (alarm ? "segodnya-alarm-s" : "segodnya-reminder-s") + sound + "-v" + vibration + (vibration ? "-pulse" : "");
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(id,
                (alarm ? "Будильники · " : "Настойчивые напоминания · ") + (sound ? "звук" : "без звука")
                    + " · " + (vibration ? "вибрация" : "без вибрации"), NotificationManager.IMPORTANCE_HIGH);
            if (!sound) channel.setSound(null, null);
            else if (alarm) channel.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM),
                new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ALARM).build());
            if (vibration) channel.setVibrationPattern(vibrationPattern(alarm));
            channel.enableVibration(vibration);
            context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
        return id;
    }

    private static boolean channelEnabled(Context context, String channelId) {
        if (Build.VERSION.SDK_INT < 26) return true;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = manager.getNotificationChannel(channelId);
        return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }
    private static PendingIntent notificationAction(Context context, String scope, String id, long at, String action, int directSnooze) {
        String proof = java.util.UUID.randomUUID().toString();
        preferences(context).edit().putString("action:" + action + ":" + id, at + ":" + proof).apply();
        Uri target = new Uri.Builder().scheme("segodnya").authority("reminder")
            .appendPath(id).appendQueryParameter("at", Long.toString(at))
            .appendQueryParameter("scope", scope).appendQueryParameter("action", action)
            .appendQueryParameter("proof", proof).build();
        boolean direct = "done".equals(action) || directSnooze > 0;
        Intent intent = new Intent(context, direct ? OrganizerAlarmReceiver.class : ReminderSnoozeActivity.class)
            .setAction("com.segodnya.app.REMINDER_ACTION").setData(target).putExtra("snoozeMinutes", directSnooze);
        return direct
            ? PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
            : PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    static synchronized boolean authorizeAction(Context context, String scope, String id, String at, String action, String proof) {
        SharedPreferences prefs = preferences(context);
        String key = "action:" + action + ":" + id;
        return !proof.isEmpty() && scope.equals(prefs.getString("scope", "guest"))
            && (at + ":" + proof).equals(prefs.getString(key, null));
    }

    static void dismissOccurrence(Context context, String id) {
        ((NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(id, 1);
    }

    static synchronized long actionGeneration(Context context) {
        return preferences(context).getLong("action-generation", 0);
    }

    static synchronized JSONArray queuedActions(Context context, String scope) {
        JSONArray result = new JSONArray();
        if (!scope.equals(preferences(context).getString("scope", "guest"))) return result;
        for (java.util.Map.Entry<String, ?> entry : preferences(context).getAll().entrySet()) {
            if (!entry.getKey().startsWith("queued-action:") || !(entry.getValue() instanceof String)) continue;
            try {
                JSONObject row = new JSONObject((String) entry.getValue());
                if (scope.equals(row.optString("scope"))) result.put(row);
            } catch (org.json.JSONException ignored) { }
        }
        return result;
    }

    static synchronized String activeScope(Context context) {
        return preferences(context).getString("scope", "guest");
    }

    static synchronized JSONArray queuedHabitMarks(Context context, String scope) {
        JSONArray queue = queuedActions(context, scope), marks = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
            JSONObject action = queue.optJSONObject(i);
            if (action != null && "done".equals(action.optString("state")) && action.optString("id").startsWith("habit:")) marks.put(action);
        }
        return marks;
    }

    static synchronized boolean acknowledgeAction(Context context, String scope, String key) {
        JSONArray queue = queuedActions(context, scope);
        for (int i = 0; i < queue.length(); i++) {
            JSONObject row = queue.optJSONObject(i);
            if (row != null && key.equals(row.optString("key"))) {
                return preferences(context).edit().remove("queued-action:" + key).commit();
            }
        }
        return false;
    }

    static synchronized boolean queueAction(Context context, Uri uri, int minutes) {
        if (uri == null) return false;
        String id = uri.getLastPathSegment(), scope = uri.getQueryParameter("scope");
        String atText = uri.getQueryParameter("at"), action = uri.getQueryParameter("action"), proof = uri.getQueryParameter("proof");
        if (id == null || scope == null || atText == null || action == null || proof == null
            || !authorizeAction(context, scope, id, atText, action, proof)) return false;
        boolean done = "done".equals(action) && minutes == 0;
        boolean snooze = "snooze".equals(action) && (minutes == -1 || minutes >= 5 && minutes <= 1440);
        if (!done && !snooze) return false;
        SharedPreferences prefs = preferences(context);
        JSONArray reminders = stored(context);
        for (int i = 0; i < reminders.length(); i++) {
            try {
                JSONObject reminder = reminders.getJSONObject(i);
                if (!id.equals(reminder.optString("id")) || !reminder.optBoolean("enabled", true)) continue;
                long at = Long.parseLong(atText), now = System.currentTimeMillis(), until = 0;
                if (at <= 0 || at > now || done && !reminder.optBoolean("allowDone", !id.startsWith("habit:"))) return false;
                if (prefs.contains("queued-action:" + proof) || occurrenceDone(withQueuedActions(context, reminder), at)) return true;
                if (snooze) {
                    if (minutes == -1) {
                        java.time.ZoneId zone = java.time.ZoneId.of(reminder.getJSONObject("schedule").getString("zone"));
                        java.time.LocalDateTime tomorrow = java.time.Instant.ofEpochMilli(now).atZone(zone)
                            .toLocalDateTime().plusDays(1).truncatedTo(java.time.temporal.ChronoUnit.MINUTES);
                        java.time.zone.ZoneOffsetTransition transition = zone.getRules().getTransition(tomorrow);
                        if (transition != null && transition.isGap()) tomorrow = transition.getDateTimeAfter();
                        until = tomorrow.atZone(zone).toInstant().toEpochMilli();
                    } else until = now + minutes * 60000L;
                }
                JSONObject queued = new JSONObject().put("key", proof).put("scope", scope).put("id", id)
                    .put("at", at).put("state", done ? "done" : "snoozed").put("snoozeUntil", until).put("recordedAt", now);
                if (id.startsWith("habit:")) {
                    java.time.ZoneId zone = java.time.ZoneId.of(reminder.getJSONObject("schedule").getString("zone"));
                    queued.put("habitDay", java.time.Instant.ofEpochMilli(at).atZone(zone).toLocalDate().toString());
                }
                if (!prefs.edit().putString("queued-action:" + proof, queued.toString())
                    .putLong("action-generation", actionGeneration(context) + 1)
                    .remove("action:done:" + id).remove("action:snooze:" + id)
                    .remove("repeat-origin:" + id).remove("repeat-due:" + id).remove("repeat-policy:" + id).commit()) return false;
                dismissOccurrence(context, id);
                rescheduleAll(context);
                HabitNotificationSyncWorker.schedule(context);
                OrganizerNotificationsPlugin.actionQueued();
                return true;
            } catch (Exception failure) { return false; }
        }
        return false;
    }

    private static JSONObject withQueuedActions(Context context, JSONObject reminder) throws Exception {
        String scope = preferences(context).getString("scope", "guest");
        JSONArray queue = queuedActions(context, scope);
        java.util.Map<Long, JSONObject> occurrences = new java.util.LinkedHashMap<>();
        JSONArray original = reminder.optJSONArray("occurrences");
        if (original != null) for (int i = 0; i < original.length(); i++) {
            JSONObject row = original.getJSONObject(i); occurrences.put(row.getLong("at"), row);
        }
        for (int i = 0; i < queue.length(); i++) {
            JSONObject action = queue.getJSONObject(i);
            if (!reminder.optString("id").equals(action.optString("id"))) continue;
            long at = action.getLong("at");
            JSONObject current = occurrences.get(at);
            if (current != null && ("done".equals(current.optString("state")) ||
                current.optLong("recordedAt") >= action.optLong("recordedAt"))) continue;
            occurrences.put(at, action);
        }
        return new JSONObject(reminder.toString()).put("occurrences", new JSONArray(occurrences.values()));
    }

    private static long pendingRepeat(SharedPreferences prefs, JSONObject reminder, long after) {
        String id = reminder.optString("id");
        long origin = prefs.getLong("repeat-origin:" + id, -1);
        long due = prefs.getLong("repeat-due:" + id, -1);
        if (origin <= 0 || due <= 0 || !reminder.optBoolean("enabled", true)
            || !fingerprint(reminder).equals(prefs.getString("repeat-policy:" + id, ""))) return -1;
        JSONArray occurrences = reminder.optJSONArray("occurrences");
        if (occurrences != null) for (int i = 0; i < occurrences.length(); i++) {
            JSONObject row = occurrences.optJSONObject(i);
            if (row == null || row.optLong("at") != origin) continue;
            if ("done".equals(row.optString("state")) ||
                ("snoozed".equals(row.optString("state")) && row.optLong("snoozeUntil") >= due)) return -1;
        }
        if (id.startsWith("habit:")) {
            java.time.ZoneId zone = java.time.ZoneId.of(reminder.optJSONObject("schedule").optString("zone"));
            if (!java.time.Instant.ofEpochMilli(origin).atZone(zone).toLocalDate()
                .equals(java.time.Instant.ofEpochMilli(Math.max(due, after)).atZone(zone).toLocalDate())) return -1;
        }
        return Math.max(due, after + 1000);
    }

    private static boolean occurrenceDone(JSONObject reminder, long origin) {
        JSONArray rows = reminder.optJSONArray("occurrences");
        if (origin <= 0 || rows == null) return false;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row != null && row.optLong("at") == origin && "done".equals(row.optString("state"))) return true;
        }
        return false;
    }

    private static long quietEnd(JSONObject reminder, JSONObject policy, long now) {
        JSONObject quiet = reminder.optJSONObject("quietHours");
        if (quiet == null || !quiet.optBoolean("enabled") || policy == null
            || "normal".equals(policy.optString("mode")) || !policy.optBoolean("respectQuietHours", true)) return -1;
        try {
            java.time.ZoneId zone = java.time.ZoneId.systemDefault();
            java.time.ZonedDateTime local = java.time.Instant.ofEpochMilli(now).atZone(zone);
            java.time.LocalTime start = java.time.LocalTime.parse(quiet.optString("start"));
            java.time.LocalTime end = java.time.LocalTime.parse(quiet.optString("end"));
            java.time.LocalTime time = local.toLocalTime();
            boolean crossesMidnight = start.isAfter(end);
            boolean inside = crossesMidnight ? !time.isBefore(start) || time.isBefore(end)
                : !time.isBefore(start) && time.isBefore(end);
            if (!inside) return -1;
            java.time.LocalDate date = local.toLocalDate();
            if (crossesMidnight && !time.isBefore(start)) date = date.plusDays(1);
            return date.atTime(end).atZone(zone).toInstant().toEpochMilli();
        } catch (java.time.DateTimeException invalid) {
            return -1;
        }
    }

    private static String fingerprint(JSONObject reminder) {
        return canonicalJson(reminder.optJSONObject("schedule"));
    }

    private static String canonicalJson(Object value) {
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            java.util.TreeSet<String> keys = new java.util.TreeSet<>();
            object.keys().forEachRemaining(keys::add);
            java.util.StringJoiner members = new java.util.StringJoiner(",", "{", "}");
            for (String key : keys) members.add(JSONObject.quote(key) + ":" + canonicalJson(object.opt(key)));
            return members.toString();
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            java.util.StringJoiner items = new java.util.StringJoiner(",", "[", "]");
            for (int i = 0; i < array.length(); i++) items.add(canonicalJson(array.opt(i)));
            return items.toString();
        }
        return value instanceof String ? JSONObject.quote((String) value) : String.valueOf(value);
    }

    private static long originalOccurrence(JSONObject reminder, long at) {
        JSONArray rows = reminder.optJSONArray("occurrences");
        if (rows != null) for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row != null && "snoozed".equals(row.optString("state")) && row.optLong("snoozeUntil") == at) {
                return row.optLong("at", at);
            }
        }
        return at;
    }
    public static synchronized void fire(Context context, String id, long at) {
        if (id == null || preferences(context).getLong("next:" + id, -1) != at) return;
        JSONArray reminders = stored(context);
        for (int index = 0; index < reminders.length(); index++) {
            try {
                JSONObject reminder = reminders.getJSONObject(index); if (!id.equals(reminder.optString("id"))) continue;
                reminder = withQueuedActions(context, reminder);
                long now = System.currentTimeMillis();
                // No flood of old occurrences after a long shutdown. One late event within six hours is useful.
                SharedPreferences prefs = preferences(context);
                prefs.edit().putLong("lastAlarmScheduledAt", at).putLong("lastAlarmFiredAt", now).putString("lastNotificationResult", "receiver_fired").apply();
                JSONObject policy = reminder.getJSONObject("schedule").optJSONObject("alertPolicy");
                String channel = deliveryChannel(context, policy);
                boolean repeating = prefs.getLong("repeat-alarm:" + id, -1) == at;
                if (repeating && pendingRepeat(prefs, reminder, now) < 0) {
                    schedule(context, reminder, now);
                    return;
                }
                long occurrence = repeating ? prefs.getLong("repeat-origin:" + id, at) : originalOccurrence(reminder, at);
                long deferUntil = quietEnd(reminder, policy, now);
                if (deferUntil > now) {
                    if (!prefs.edit().putLong("repeat-origin:" + id, occurrence).putLong("repeat-due:" + id, deferUntil)
                        .putString("repeat-policy:" + id, fingerprint(reminder)).commit()) return;
                    schedule(context, reminder, now);
                    return;
                }
                if (!allowed(context) || !NotificationManagerCompat.from(context).areNotificationsEnabled()) {
                    prefs.edit().putString("lastNotificationResult", "notifications_disabled").apply();
                } else if (!channelEnabled(context, channel)) {
                    prefs.edit().putString("lastNotificationResult", "notification_channel_disabled").apply();
                } else if (now - at >= 6 * 3_600_000L) {
                    prefs.edit().putString("lastNotificationResult", "too_late_after_alarm").apply();
                } else if (prefs.getLong("shown:" + id, -1) == at) {
                    prefs.edit().putString("lastNotificationResult", "duplicate_suppressed").apply();
                } else {
                    int interval = policy == null ? 0 : policy.optInt("repeatMinutes", 15);
                    String mode = policy == null ? "normal" : policy.optString("mode", "normal");
                    if (("persistent".equals(mode) || "alarm".equals(mode)) && interval >= 5 && interval <= 1440) {
                        if (!prefs.edit().putLong("repeat-origin:" + id, occurrence)
                            .putLong("repeat-due:" + id, Math.max(now, at) + interval * 60000L)
                            .putString("repeat-policy:" + id, fingerprint(reminder)).commit()) return;
                    }
                    NotificationManager notifications = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                    ensureChannel(context);
                    Intent open = new Intent(context, MainActivity.class).setAction(Intent.ACTION_VIEW)
                        .setData(Uri.parse("segodnya://reminder/" + Uri.encode(id))).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    PendingIntent content = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    NotificationCompat.Builder notification = new NotificationCompat.Builder(context, channel)
                        .setSmallIcon(android.R.drawable.ic_popup_reminder).setContentTitle(id.startsWith("habit:") ? "Сегодня · привычка" : "Сегодня · напоминание")
                        .setContentText(reminder.optString("title", "Напоминание")).setContentIntent(content).setAutoCancel(true)
                        .setPriority(NotificationCompat.PRIORITY_HIGH);
                    if (Build.VERSION.SDK_INT < 26 && policy != null && !"normal".equals(mode)) {
                        int defaults = policy.optBoolean("sound", true) && !"alarm".equals(mode) ? NotificationCompat.DEFAULT_SOUND : 0;
                        if (policy.optBoolean("vibration", true)) notification.setVibrate(vibrationPattern("alarm".equals(mode)));
                        notification.setDefaults(defaults);
                        if ("alarm".equals(mode) && policy.optBoolean("sound", true)) {
                            notification.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM));
                        }
                    }
                    if (!id.startsWith("calendar:")) {
                        String scope = prefs.getString("scope", "guest");
                        boolean canComplete = reminder.optBoolean("allowDone", !id.startsWith("habit:"));
                        PendingIntent done = canComplete ? notificationAction(context, scope, id, occurrence, "done", 0) : null;
                        if (done != null) notification.addAction(0, "Выполнено", done);
                        int snooze = policy == null || "normal".equals(mode) ? 0
                            : Math.max(5, Math.min(1440, policy.optInt("snoozeMinutes", 10)));
                        String snoozeLabel = snooze == 0 ? "Отложить" : "Отложить на " + snooze + " мин";
                        PendingIntent defer = notificationAction(context, scope, id, occurrence, "snooze", snooze);
                        notification.addAction(0, snoozeLabel, defer);
                        if ("alarm".equals(mode)) {
                            notification.setCategory(NotificationCompat.CATEGORY_ALARM);
                            if (Build.VERSION.SDK_INT < 34 || notifications.canUseFullScreenIntent()) {
                                Intent screen = new Intent(context, ReminderAlarmActivity.class)
                                    .setData(new Uri.Builder().scheme("segodnya").authority("alarm-screen").appendPath(id)
                                        .appendPath(Long.toString(at)).build())
                                    .putExtra("title", reminder.optString("title", "Напоминание"))
                                    .putExtra("when", occurrence).putExtra("done", done)
                                    .putExtra("snooze", defer).putExtra("snoozeLabel", snoozeLabel);
                                notification.setFullScreenIntent(PendingIntent.getActivity(context, 0, screen,
                                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE), true);
                            }
                        }
                    }
                    notifications.notify(id, 1, notification.build());
                    boolean storedShown = prefs.edit().putLong("shown:" + id, at).commit();
                    prefs.edit().putLong("lastNotificationPostedAt", System.currentTimeMillis()).putString("lastNotificationResult", storedShown ? "posted_to_android" : "posted_state_not_saved").apply();
                }
                schedule(context, reminder, Math.max(now, at)); return;
            } catch (Exception error) {
                String reason = error instanceof SecurityException ? "notification_post_denied"
                    : error instanceof IllegalArgumentException ? "invalid_alarm_payload" : "alarm_delivery_failed";
                preferences(context).edit().putString("lastNotificationResult", reason).apply(); return;
            }
        }
    }
}
