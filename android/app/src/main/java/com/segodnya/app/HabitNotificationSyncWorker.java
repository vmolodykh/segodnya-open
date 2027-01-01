package com.segodnya.app;

import android.content.Context;
import android.net.Uri;
import androidx.annotation.NonNull;
import androidx.javascriptengine.JavaScriptIsolate;
import androidx.javascriptengine.JavaScriptSandbox;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseUser;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public final class HabitNotificationSyncWorker extends Worker {
    public HabitNotificationSyncWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static boolean canSync(Context context, String scope) {
        return android.os.Build.VERSION.SDK_INT >= 26 && ownsQueue(context, scope) && JavaScriptSandbox.isSupported();
    }

    static void schedule(Context context) {
        FirebaseUser user = BackupAccountPlugin.confirmedUser(context);
        if (user == null || !canSync(context, user.getUid()) || OrganizerAlarms.queuedHabitMarks(context, user.getUid()).length() == 0) return;
        WorkManager.getInstance(context).enqueueUniqueWork("segodnya-habit-notification-sync",
            ExistingWorkPolicy.APPEND_OR_REPLACE, new OneTimeWorkRequest.Builder(HabitNotificationSyncWorker.class)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build());
    }

    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        FirebaseUser user = BackupAccountPlugin.confirmedUser(context);
        if (user == null) return Result.success();
        String uid = user.getUid();
        JSONArray actions = OrganizerAlarms.queuedHabitMarks(context, uid);
        if (actions.length() == 0 || !canSync(context, uid)) return Result.success();
        try (JavaScriptSandbox sandbox = JavaScriptSandbox.createConnectedInstanceAsync(context).get(15, TimeUnit.SECONDS);
             JavaScriptIsolate isolate = sandbox.createIsolate()) {
            try (var source = context.getAssets().open("habit-sync/habit-sync.js")) {
                isolate.evaluateJavaScriptAsync(readUtf8(source)).get(15, TimeUnit.SECONDS);
            }
            String token = Tasks.await(user.getIdToken(false), 15, TimeUnit.SECONDS).getToken();
            if (token == null || token.isEmpty()) return Result.retry();
            String url = context.getString(R.string.backup_database_root) + "/segodnya/v2/users/"
                + Uri.encode(uid) + "/organizer.json?auth=" + Uri.encode(token);
            String namespace = context.getString(R.string.backup_database_namespace);
            if (!namespace.isEmpty()) url += "&ns=" + Uri.encode(namespace);
            for (int attempt = 0; attempt < 3; attempt++) {
                if (!ownsQueue(context, uid)) return Result.success();
                HttpURLConnection read = connection(url);
                String etag;
                String raw;
                try {
                    read.setRequestProperty("X-Firebase-ETag", "true");
                    if (read.getResponseCode() != 200) return Result.retry();
                    etag = read.getHeaderField("ETag");
                    if (etag == null) return Result.retry();
                    try (var stream = read.getInputStream()) {
                        raw = readUtf8(stream);
                    }
                } finally { read.disconnect(); }
                String script = "JSON.stringify(SegodnyaHabitSync.applyQueuedHabitMarks(JSON.parse("
                    + JSONObject.quote(raw) + "),JSON.parse(" + JSONObject.quote(actions.toString()) + "),"
                    + JSONObject.quote(LocalDate.now().toString()) + "))";
                JSONObject result = new JSONObject(isolate.evaluateJavaScriptAsync(script).get(20, TimeUnit.SECONDS));
                JSONObject replacement = result.optJSONObject("replacement");
                JSONArray acknowledged = result.getJSONArray("acknowledged");
                if (!ownsQueue(context, uid)) return Result.success();
                if (replacement != null) {
                    HttpURLConnection write = connection(url);
                    try {
                        write.setRequestMethod("PUT");
                        write.setRequestProperty("If-Match", etag);
                        write.setRequestProperty("Content-Type", "application/json");
                        byte[] bytes = replacement.toString().getBytes(StandardCharsets.UTF_8);
                        write.setFixedLengthStreamingMode(bytes.length);
                        write.setDoOutput(true);
                        try (var stream = write.getOutputStream()) { stream.write(bytes); }
                        int status = write.getResponseCode();
                        if (status == 412) continue;
                        if (status != 200) return Result.retry();
                    } finally { write.disconnect(); }
                }
                for (int i = 0; i < acknowledged.length(); i++) {
                    if (!ownsQueue(context, uid)) return Result.success();
                    OrganizerAlarms.acknowledgeAction(context, uid, acknowledged.getString(i));
                }
                return OrganizerAlarms.queuedHabitMarks(context, uid).length() == 0 ? Result.success() : Result.retry();
            }
        } catch (Exception error) {
            android.util.Log.w("HabitNotificationSync", "Retrying queued mark: " + error.getClass().getSimpleName());
            // Keep the durable action for a retry. The next conditional read also covers a lost PUT response.
            return Result.retry();
        }
        return Result.retry();
    }

    private static boolean ownsQueue(Context context, String uid) {
        FirebaseUser user = BackupAccountPlugin.confirmedUser(context);
        return user != null && uid.equals(user.getUid()) && OrganizerAlarms.activeScope(context).equals(uid);
    }

    private static String readUtf8(InputStream input) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int size;
        while ((size = input.read(buffer)) != -1) output.write(buffer, 0, size);
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    private static HttpURLConnection connection(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(15000);
        return connection;
    }
}
