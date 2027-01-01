package com.segodnya.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.TimeZone;

final class BackupAttemptLedger {
    private static final int DAILY_LIMIT = 8;

    private BackupAttemptLedger() {}

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("segodnya-backup-attempts", Context.MODE_PRIVATE);
    }

    static synchronized void beginRotation(Context context, String fileId) {
        SharedPreferences prefs = store(context);
        String verifiedKey = prefs.getString("file:" + fileId, "");
        if (!verifiedKey.isEmpty() && fileId.equals(prefs.getString(verifiedKey, ""))
            && !prefs.edit().putString("delete:" + fileId, verifiedKey).commit()) {
            throw new IllegalStateException("Could not record archive removal");
        }
    }

    static synchronized String rotatingFile(Context context, String uid, String contentHash) {
        SharedPreferences prefs = store(context);
        String key = uid + ":verified:" + contentHash;
        String id = prefs.getString(key, "");
        return key.equals(prefs.getString("delete:" + id, "")) ? id : "";
    }

    static synchronized void confirmRotation(Context context, String fileId) {
        SharedPreferences prefs = store(context);
        String key = prefs.getString("delete:" + fileId, "");
        if (key.isEmpty()) return;
        SharedPreferences.Editor change = prefs.edit().remove("delete:" + fileId).remove("file:" + fileId);
        if (fileId.equals(prefs.getString(key, ""))) change.remove(key);
        if (!change.commit()) throw new IllegalStateException("Could not confirm archive removal");
    }

    static synchronized boolean reserve(Context context, String uid, String operationId, String contentHash) {
        if (uid.isEmpty() || !operationId.matches("[A-Za-z0-9_-]+") || !contentHash.matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("Invalid backup identity");
        }
        SimpleDateFormat clock = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        clock.setTimeZone(TimeZone.getTimeZone("UTC"));
        String day = clock.format(new Date());
        SharedPreferences prefs = store(context);
        String pendingKey = uid + ":pending:" + contentHash;
        String pending = prefs.getString(pendingKey, operationId);
        if (!operationId.equals(pending)) throw new IllegalStateException("Another upload is unresolved");
        String confirmed = prefs.getString(uid + ":verified:" + contentHash, operationId);
        if (!operationId.equals(confirmed)) throw new IllegalStateException("Another upload already verified");
        String dayKey = uid + ":day";
        String idsKey = uid + ":ids";
        HashSet<String> ids = day.equals(prefs.getString(dayKey, ""))
            ? new HashSet<>(prefs.getStringSet(idsKey, java.util.Collections.emptySet())) : new HashSet<>();
        if (!ids.contains(operationId) && ids.size() >= DAILY_LIMIT) return false;
        ids.add(operationId);
        if (!prefs.edit().putString(dayKey, day).putStringSet(idsKey, ids).putString(pendingKey, operationId).commit()) {
            throw new IllegalStateException("Backup attempt could not be recorded");
        }
        return true;
    }

    static synchronized void verified(Context context, String uid, String id, String contentHash) {
        SharedPreferences prefs = store(context);
        String key = uid + ":pending:" + contentHash;
        if (id.equals(prefs.getString(key, "")) && !prefs.edit().remove(key)
            .putString(uid + ":verified:" + contentHash, id)
            .putString("file:" + id, uid + ":verified:" + contentHash).commit()) {
            throw new IllegalStateException("Could not confirm backup");
        }
    }
}
