package com.segodnya.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.provider.DocumentsContract;
import androidx.annotation.NonNull;
import androidx.work.*;
import com.google.firebase.auth.FirebaseUser;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.json.JSONArray;

public final class LocalBackupWorker extends Worker {
    private static final String PERIODIC = "segodnya-local-backup";
    private static final String MANUAL = "segodnya-local-backup-now";

    public LocalBackupWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static SharedPreferences settings(Context context, String uid) {
        return context.getSharedPreferences("segodnya-local-backup-" + uid, Context.MODE_PRIVATE);
    }

    static boolean hasGrant(Context context, Uri tree) {
        return context.getContentResolver().getPersistedUriPermissions().stream()
            .anyMatch(grant -> grant.getUri().equals(tree) && grant.isReadPermission() && grant.isWritePermission());
    }

    static void schedule(Context context, String uid, boolean enabled, int hours) {
        var manager = WorkManager.getInstance(context);
        if (!enabled) { manager.cancelUniqueWork(PERIODIC + uid); return; }
        manager.enqueueUniquePeriodicWork(PERIODIC + uid, ExistingPeriodicWorkPolicy.UPDATE,
            new PeriodicWorkRequest.Builder(LocalBackupWorker.class, hours, TimeUnit.HOURS)
                .setInputData(new Data.Builder().putString("uid", uid).build()).build());
    }

    static void runOnce(Context context, String uid, boolean interruptWrite) {
        WorkManager.getInstance(context).enqueueUniqueWork(MANUAL, ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(LocalBackupWorker.class)
                .setInputData(new Data.Builder().putString("uid", uid).putBoolean("manual", true).putBoolean("interruptWrite", interruptWrite).build())
                .setInitialDelay("com.segodnya.backuptest".equals(context.getPackageName()) ? 8 : 0, TimeUnit.SECONDS).build());
    }

    private static boolean current(Context context, FirebaseUser user, JSONObject envelope) {
        var confirmed = BackupAccountPlugin.confirmedUser(context);
        return confirmed != null && user.getUid().equals(confirmed.getUid())
            && user.getUid().equals(envelope.optString("uid"))
            && envelope.optLong("generation", -1) == ProductionDriveBackupWorker.settings(context).getLong("generation", 0)
            && envelope.optLong("actionGeneration", -1) == OrganizerAlarms.actionGeneration(context)
            && OrganizerAlarms.queuedActions(context, user.getUid()).length() == 0;
    }

    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        FirebaseUser user = BackupAccountPlugin.confirmedUser(context);
        String requestedUid = getInputData().getString("uid");
        boolean manual = getInputData().getBoolean("manual", false);
        if (user == null || (requestedUid != null && !requestedUid.equals(user.getUid()))) return Result.success();
        SharedPreferences prefs = settings(context, user.getUid());
        final boolean withoutWebView = !MainActivity.isWebViewPresent();
        if (!manual && !prefs.getBoolean("automatic", false)) return Result.success();
        String folder = prefs.getString("folder", "");
        if (folder.isEmpty()) return Result.success();
        Uri tree = Uri.parse(folder);
        if (!hasGrant(context, tree)) {
            prefs.edit().putString("status", "Нет доступа к папке").apply();
            return Result.failure();
        }
        if (!BackupOperationLock.tryAcquire()) return Result.retry();
        try {
            JSONObject envelope;
            synchronized (DriveBackupWorker.FILE_LOCK) {
                if (!ProductionDriveBackupWorker.snapshotFile(context).getBaseFile().exists()) return Result.retry();
                envelope = new JSONObject(new String(ProductionDriveBackupWorker.snapshotFile(context).readFully(), StandardCharsets.UTF_8));
            }
            var connectivity = context.getSystemService(ConnectivityManager.class);
            boolean offline = connectivity != null && connectivity.getActiveNetwork() == null;
            if (!current(context, user, envelope) || (!offline
                && !envelope.getString("cloudHash").equals(ProductionDriveBackupWorker.readCloudHash(context, user)))) {
                prefs.edit().putString("status", "Ожидаем актуальный снимок").apply();
                return Result.retry();
            }
            byte[] archive = envelope.getString("archive").getBytes(StandardCharsets.UTF_8);
            String hash = DriveBackupWorker.sha256(archive);
            String snapshotDate = new JSONObject(envelope.getString("archive")).getString("exportedAt");
            String label = offline ? "Офлайн: проверена копия снимка от " + snapshotDate : "Архив проверен: " + java.time.Instant.now();
            var resolver = context.getContentResolver();
            String contentHash = envelope.getString("contentHash");
            Uri directory = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            Uri previous = Uri.parse(prefs.getString("lastFile", ""));
            synchronized (DriveBackupWorker.CONTROL_LOCK) {
                synchronized (OrganizerAlarms.class) {
                    if (!current(context, user, envelope) || !folder.equals(prefs.getString("folder", ""))
                        || (!manual && !prefs.getBoolean("automatic", false))) return Result.retry();
                    if (contentHash.equals(prefs.getString("lastContent", "")) && previous.getAuthority() != null
                        && prefs.getString("lastHash", "").equals(readHash(context, previous, 8 * 1024 * 1024))) return Result.success();
                    String pendingTree = prefs.getString("pendingTree", "");
                    String pendingName = prefs.getString("pendingName", "");
                    if (!folder.equals(pendingTree) || pendingName.isEmpty()) {
                        pendingName = "segodnya-backup-" + java.util.UUID.randomUUID() + ".json";
                        if (!prefs.edit().putString("pendingTree", folder).putString("pendingName", pendingName)
                            .remove("pendingFile").commit()) throw new java.io.IOException("Journal pending");
                    }
                    String pendingFile = prefs.getString("pendingFile", "");
                    Uri file = findPending(context, tree, pendingName);
                    if (file != null && !pendingFile.isEmpty() && !file.equals(Uri.parse(pendingFile))) {
                        throw new java.io.IOException("Pending file was replaced");
                    }
                    if (file == null) file = DocumentsContract.createDocument(resolver, directory, "application/json", pendingName);
                    if (file == null) throw new java.io.IOException("Document unavailable");
                    if (!prefs.edit().putString("pendingFile", file.toString()).commit()) throw new java.io.IOException("Journal pending");
                    if (!hash.equals(readHash(context, file, archive.length))) {
                        try (var stream = resolver.openOutputStream(file, "rwt")) {
                            if (stream == null) throw new java.io.IOException("Document unavailable");
                            if ("com.segodnya.backuptest".equals(context.getPackageName())
                                && getInputData().getBoolean("interruptWrite", false) && getRunAttemptCount() == 0) {
                                stream.write(archive, 0, archive.length / 2);
                                throw new java.io.IOException(new android.system.ErrnoException("write", android.system.OsConstants.ENOSPC));
                            }
                            stream.write(archive);
                        }
                    }
                    if (!hash.equals(readHash(context, file, archive.length))) throw new java.io.IOException("Verification failed");
                    JSONArray records = new JSONArray(prefs.getString("history", "[]"));
                    records.put(new JSONObject().put("tree", folder).put("file", file.toString()).put("sha256", hash).put("content", contentHash).put("date", System.currentTimeMillis()));
                    if (!prefs.edit().putString("history", records.toString()).putString("lastFile", file.toString()).putString("lastContent", contentHash)
                        .putString("lastHash", hash).remove("pendingTree").remove("pendingName").remove("pendingFile").putString("status", label).putBoolean("verifiedWithoutWebView", withoutWebView && !MainActivity.isWebViewPresent()).commit()) {
                        throw new java.io.IOException("Verification status not saved");
                    }
                    if (!offline) rotate(context, prefs, records, tree, file);
                }
            }
            return Result.success();
        } catch (Exception error) {
            String message = "Не удалось записать или проверить копию";
            for (Throwable cause = error; cause != null; cause = cause.getCause()) {
                if (cause instanceof android.system.ErrnoException
                    && ((android.system.ErrnoException) cause).errno == android.system.OsConstants.ENOSPC) {
                    message = "В выбранной папке недостаточно места. Освободите место для новой копии.";
                    break;
                }
            }
            prefs.edit().putString("status", message).apply();
            return Result.retry();
        } finally { BackupOperationLock.release(); }
    }

    private static Uri findPending(Context context, Uri tree, String name) throws java.io.IOException {
        String documentId = DocumentsContract.getTreeDocumentId(tree);
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, documentId);
        String[] columns = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME};
        try (var cursor = context.getContentResolver().query(children, columns, null, null, null)) {
            if (cursor == null) throw new java.io.IOException("Folder unavailable");
            while (cursor.moveToNext()) {
                if (name.equals(cursor.getString(1))) return DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0));
            }
        }
        return null;
    }
    private static void rotate(Context context, SharedPreferences prefs, JSONArray records, Uri tree, Uri latest) throws Exception {
        int limit = Math.max(1, Math.min(100, prefs.getInt("limit", 8)));
        int currentFolderCount = 0;
        for (int i = records.length() - 1; i >= 0; i--) {
            JSONObject record = records.getJSONObject(i);
            if (!tree.toString().equals(record.optString("tree"))) continue;
            Uri file = Uri.parse(record.getString("file"));
            if (++currentFolderCount <= limit || latest.equals(file)) continue;
            if (!tree.getAuthority().equals(file.getAuthority()) ||
                !DocumentsContract.getTreeDocumentId(tree).equals(DocumentsContract.getTreeDocumentId(file))) continue;
            if (!record.getString("sha256").equals(readHash(context, file, 8 * 1024 * 1024))) continue;
            // Only a previously recorded and still byte-identical archive may be removed.
            if (DocumentsContract.deleteDocument(context.getContentResolver(), file)) {
                records.remove(i);
                if (!prefs.edit().putString("history", records.toString()).commit()) break;
            }
        }
    }
    private static String readHash(Context context, Uri file, int maximum) {
        try (InputStream stream = context.getContentResolver().openInputStream(file)) {
            if (stream == null) return "";
            java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[8192];
            int total = 0;
            for (int n; (n = stream.read(buffer)) != -1;) {
                total += n;
                if (total > maximum) return "";
                digest.update(buffer, 0, n);
            }
            StringBuilder hex = new StringBuilder(64);
            for (byte value : digest.digest()) hex.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
            return hex.toString();
        } catch (Exception error) { return ""; }
    }
}
