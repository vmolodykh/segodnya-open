package com.segodnya.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.AtomicFile;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.WorkerParameters;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseUser;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Isolated physical-device test. Never included in com.segodnya.app. */
public final class BackupTestWorker extends DriveBackupWorker {
    private static final String FOLDER = "Сегодня — тестовые резервные копии Android";
    private static final int MAX_BYTES = 8 * 1024 * 1024;

    public BackupTestWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void schedule(Context context) {
        Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        WorkManager manager = WorkManager.getInstance(context);
        manager.enqueueUniquePeriodicWork("qa-drive-periodic", ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(BackupTestWorker.class, 6, TimeUnit.HOURS)
                .setInitialDelay(6, TimeUnit.HOURS).setConstraints(constraints).build());
        manager.enqueueUniqueWork("qa-drive-diagnostic", ExistingWorkPolicy.REPLACE,
            new OneTimeWorkRequest.Builder(BackupTestWorker.class)
                .setInitialDelay(20, TimeUnit.SECONDS).setConstraints(constraints).build());
    }

    private static SharedPreferences fixtureControl(Context context) {
        return context.getSharedPreferences("backup-qa-snapshot-control", Context.MODE_PRIVATE);
    }

    static String status(Context context) { return fixtureControl(context).getString("workerStatus", "idle"); }

    private static AtomicFile fixtureArtifact(Context context) {
        return new AtomicFile(new File(context.getFilesDir(), "qa-backup-artifact.json"));
    }

    private static boolean valid(Context context, JSONObject envelope, FirebaseUser user) {
        SharedPreferences settings = fixtureControl(context);
        synchronized (OrganizerAlarms.class) {
            return user != null && user.getUid().equals(envelope.optString("uid"))
                && envelope.optLong("generation", -1) == settings.getLong("generation", 0)
                && envelope.optLong("actionGeneration", -1) == OrganizerAlarms.actionGeneration(context)
                && OrganizerAlarms.queuedActions(context, user.getUid()).length() == 0;
        }
    }

    static void stage(Context context, JSONObject envelope) throws Exception {
        FirebaseUser user = BackupTestAuthPlugin.firebaseAuth(context).getCurrentUser();
        if (!valid(context, envelope, user)) throw new IllegalStateException("Тестовый снимок изменился");
        JSONObject archive = new JSONObject(envelope.getString("archive"));
        if (archive.getInt("formatVersion") != 2 || !envelope.getString("cloudHash").matches("[a-f0-9]{64}")
            || !envelope.getString("contentHash").matches("[a-f0-9]{64}")
            || !archive.getJSONObject("integrity").getString("sha256").matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("Некорректный тестовый архив");
        }
        byte[] bytes = envelope.toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BYTES) throw new IllegalArgumentException("Тестовый архив слишком велик");
        synchronized (FILE_LOCK) {
            AtomicFile file = fixtureArtifact(context);
            FileOutputStream stream = file.startWrite();
            try {
                stream.write(bytes);
                file.finishWrite(stream);
            } catch (Exception error) {
                file.failWrite(stream);
                throw error;
            }
        }
        fixtureControl(context).edit().putString("workerStatus", "scheduled").commit();
    }

    @Override protected FirebaseUser currentUser(Context context) { return BackupTestAuthPlugin.firebaseAuth(context).getCurrentUser(); }
    @Override protected String cloudStateHash(FirebaseUser user) throws Exception { return cloudHash(user); }
    @Override protected String folderName() { return FOLDER; }
    @Override protected SharedPreferences control(Context context) { return fixtureControl(context); }
    @Override protected AtomicFile artifact(Context context) { return fixtureArtifact(context); }
    @Override protected boolean webViewPresent() { return BackupTestAuthPlugin.testWebViewPresent; }
    @Override protected String journalPrefix() { return "qa-drive-"; }
    @Override protected String readbackHash(JSONObject properties) {
        return properties.optString("fileSha256", properties.optString("qaArchiveSha"));
    }
    @Override protected boolean discardUploadResponse(Context context) {
        return fixtureControl(context).getBoolean("qaLoseUploadResponse", false)
            && fixtureControl(context).edit().remove("qaLoseUploadResponse").commit();
    }

    static String cloudHash(FirebaseUser user) throws Exception {
        String token = Tasks.await(user.getIdToken(false), 15, TimeUnit.SECONDS).getToken();
        String base = "http://127.0.0.1:9000/segodnya/v2/users/" + Uri.encode(user.getUid())
            + ".json?ns=demo-segodnya-backup-android-default-rtdb&auth=" + Uri.encode(token);
        return sha256(request(base, "GET", null, null, null, null));
    }

}
