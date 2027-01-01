package com.segodnya.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.AtomicFile;
import androidx.annotation.NonNull;
import androidx.work.WorkerParameters;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseUser;
import java.io.File;
import java.util.concurrent.TimeUnit;

public final class ProductionDriveBackupWorker extends DriveBackupWorker {
    public ProductionDriveBackupWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    @Override protected FirebaseUser currentUser(Context context) {
        FirebaseUser user = BackupAccountPlugin.confirmedUser(context);
        return user != null && user.getUid().equals(control(context).getString("enabledUid", "")) ? user : null;
    }

    @Override protected String cloudStateHash(FirebaseUser user) throws Exception { return readCloudHash(getApplicationContext(), user); }

    static String readCloudHash(Context context, FirebaseUser user) throws Exception {
        String token = Tasks.await(user.getIdToken(false), 15, TimeUnit.SECONDS).getToken();
        if (token == null || token.isEmpty()) throw new IllegalStateException("Missing Firebase session");
        String url = context.getString(R.string.backup_database_root) + "/segodnya/v2/users/"
            + Uri.encode(user.getUid()) + ".json?auth=" + Uri.encode(token);
        String namespace = context.getString(R.string.backup_database_namespace);
        if (!namespace.isEmpty()) url += "&ns=" + Uri.encode(namespace);
        return sha256(request(url, "GET", null, null, null, null));
    }

    @Override protected String folderName() { return getApplicationContext().getString(R.string.backup_drive_folder); }

    @Override protected SharedPreferences control(Context context) { return settings(context); }

    static SharedPreferences settings(Context context) {
        return context.getSharedPreferences("segodnya-background-drive", Context.MODE_PRIVATE);
    }

    @Override protected AtomicFile artifact(Context context) { return snapshotFile(context); }

    static AtomicFile snapshotFile(Context context) {
        return new AtomicFile(new File(context.getFilesDir(), "segodnya-background-snapshot.json"));
    }

    static void schedule(Context context) {
        WorkManager.getInstance(context).enqueueUniquePeriodicWork("segodnya-drive-backup",
            ExistingPeriodicWorkPolicy.KEEP, new PeriodicWorkRequest.Builder(ProductionDriveBackupWorker.class, 6, TimeUnit.HOURS)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInitialDelay(6, TimeUnit.HOURS).build());
    }

    static void scheduleTestRun(Context context) {
        if (!"com.segodnya.backuptest".equals(context.getPackageName())) throw new IllegalStateException("Test package required");
        WorkManager.getInstance(context).enqueueUniqueWork("segodnya-drive-integration-test",
            ExistingWorkPolicy.REPLACE, new OneTimeWorkRequest.Builder(ProductionDriveBackupWorker.class)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInitialDelay(15, TimeUnit.SECONDS).build());
    }

    @Override protected boolean webViewPresent() { return MainActivity.isWebViewPresent(); }
}
