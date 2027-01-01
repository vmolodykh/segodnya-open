package com.segodnya.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseUser;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

@CapacitorPlugin(name = "BackupAccount")
public final class BackupAccountPlugin extends Plugin {
    @Override public void load() {
        getBridge().getWebView().addJavascriptInterface(this, "SegodnyaBackupFence");
    }

    @android.webkit.JavascriptInterface
    public boolean invalidate() {
        synchronized (DriveBackupWorker.CONTROL_LOCK) {
            SharedPreferences control = ProductionDriveBackupWorker.settings(getContext());
            return control.edit().putLong("generation", control.getLong("generation", 0) + 1)
                .remove("enabledUid").commit();
        }
    }

    @PluginMethod public void snapshotProof(PluginCall call) {
        FirebaseUser user = confirmedUser(getContext());
        if (user == null || !user.getUid().equals(call.getString("uid"))) {
            call.reject("Нативный аккаунт не подтверждён");
            return;
        }
        long generation = ProductionDriveBackupWorker.settings(getContext()).getLong("generation", 0);
        long actionGeneration = OrganizerAlarms.actionGeneration(getContext());
        new Thread(() -> {
            try {
                call.resolve(new JSObject().put("generation", generation).put("actionGeneration", actionGeneration)
                    .put("cloudHash", ProductionDriveBackupWorker.readCloudHash(getContext(), user)));
            } catch (Exception error) { call.reject("Не удалось сверить облачный снимок"); }
        }, "segodnya-backup-snapshot").start();
    }

    @PluginMethod public void stageArchive(PluginCall call) {
        synchronized (DriveBackupWorker.CONTROL_LOCK) {
            synchronized (OrganizerAlarms.class) {
                try {
                    Context context = getContext();
                    FirebaseUser user = confirmedUser(context);
                    SharedPreferences control = ProductionDriveBackupWorker.settings(context);
                    JSONObject envelope = call.getData();
                    if (user == null || !user.getUid().equals(envelope.getString("uid"))
                        || envelope.getLong("generation") != control.getLong("generation", 0)
                        || envelope.getLong("actionGeneration") != OrganizerAlarms.actionGeneration(context)
                        || OrganizerAlarms.queuedActions(context, user.getUid()).length() != 0) {
                        throw new IllegalStateException("Snapshot changed");
                    }
                    if (!envelope.getString("cloudHash").matches("[a-f0-9]{64}")
                        || !envelope.getString("contentHash").matches("[a-f0-9]{64}")
                        || new JSONObject(envelope.getString("archive")).getInt("formatVersion") != 2) {
                        throw new IllegalArgumentException("Invalid archive");
                    }
                    byte[] content = envelope.toString().getBytes(StandardCharsets.UTF_8);
                    if (content.length > 8 * 1024 * 1024) throw new IllegalArgumentException("Archive too large");
                    synchronized (DriveBackupWorker.FILE_LOCK) {
                        android.util.AtomicFile file = ProductionDriveBackupWorker.snapshotFile(context);
                        FileOutputStream output = file.startWrite();
                        try {
                            output.write(content);
                            file.finishWrite(output);
                        } catch (Exception error) {
                            file.failWrite(output);
                            throw error;
                        }
                    }
                    boolean driveEnabled = call.getBoolean("driveEnabled", true);
                    var update = control.edit();
                    if (driveEnabled) update.putString("enabledUid", user.getUid());
                    else update.remove("enabledUid");
                    if (!update.commit()) throw new IllegalStateException("Snapshot pending");
                    if (driveEnabled) ProductionDriveBackupWorker.schedule(context);
                    if ("com.segodnya.backuptest".equals(context.getPackageName()) && call.getBoolean("diagnostic", false)) {
                        ProductionDriveBackupWorker.scheduleTestRun(context);
                    }
                    call.resolve();
                } catch (Exception error) { call.reject("Снимок изменился или не сохранился"); }
            }
        }
    }

    private static SharedPreferences owner(Context context) {
        return context.getSharedPreferences("segodnya-backup-account", Context.MODE_PRIVATE);
    }

    static FirebaseUser confirmedUser(Context context) {
        FirebaseUser user = nativeUser(context);
        String confirmedUid = owner(context).getString("uid", "");
        return user != null && user.getUid().equals(confirmedUid) ? user : null;
    }

    private static FirebaseUser nativeUser(Context context) {
        try {
            return FirebaseAuth.getInstance(FirebaseApp.getInstance(context.getString(R.string.backup_firebase_app))).getCurrentUser();
        } catch (IllegalStateException error) {
            return null;
        }
    }

    @PluginMethod public void confirm(PluginCall call) {
        String webUid = call.getString("uid", "");
        FirebaseUser nativeUser = nativeUser(getContext());
        boolean matches = nativeUser != null && nativeUser.getUid().equals(webUid);
        if (!matches && !invalidate()) {
            call.reject("Не удалось отключить фоновое резервирование.");
            return;
        }
        SharedPreferences.Editor editor = owner(getContext()).edit();
        boolean saved = (matches ? editor.putString("uid", webUid) : editor.remove("uid")).commit();
        if (!saved) {
            call.reject("Не удалось сохранить подтверждение аккаунта Android.");
            return;
        }
        if (matches) HabitNotificationSyncWorker.schedule(getContext());
        call.resolve(new JSObject().put("confirmed", matches && confirmedUser(getContext()) != null));
    }
}
