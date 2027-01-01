package com.segodnya.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.AtomicFile;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseUser;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** Native Drive transfer and verification used by Android backup work. */
public abstract class DriveBackupWorker extends Worker {
    private static final String DRIVE = "https://www.googleapis.com/drive/v3/files";
    private static final String FOLDER_TYPE = "application/vnd.google-apps.folder";
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    static final Object CONTROL_LOCK = new Object();
    static final Object FILE_LOCK = new Object();

    protected DriveBackupWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    protected abstract FirebaseUser currentUser(Context context);
    protected abstract String cloudStateHash(FirebaseUser user) throws Exception;
    protected abstract String folderName();
    protected abstract SharedPreferences control(Context context);
    protected abstract AtomicFile artifact(Context context);
    protected abstract boolean webViewPresent();
    protected String journalPrefix() { return "drive-backup-"; }
    protected String readbackHash(JSONObject properties) { return properties.optString("fileSha256"); }
    protected boolean discardUploadResponse(Context context) { return false; }

    private Result report(String state, Result result) {
        control(getApplicationContext()).edit().putString("workerStatus", state).commit();
        return result;
    }

    private boolean valid(Context context, JSONObject envelope, FirebaseUser user) {
        SharedPreferences settings = control(context);
        synchronized (OrganizerAlarms.class) {
            return user != null && user.getUid().equals(envelope.optString("uid"))
                && envelope.optLong("generation", -1) == settings.getLong("generation", 0)
                && envelope.optLong("actionGeneration", -1) == OrganizerAlarms.actionGeneration(context)
                && OrganizerAlarms.queuedActions(context, user.getUid()).length() == 0;
        }
    }

    protected static byte[] request(String address, String method, String token, String contentType, byte[] body, android.net.Network network) throws Exception {
        URL url = new URL(address);
        HttpURLConnection conn = (HttpURLConnection) (network == null ? url.openConnection() : network.openConnection(url));
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(15000);
        conn.setRequestMethod(method);
        if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
        try {
            if (body != null) {
                conn.setRequestProperty("Content-Type", contentType);
                conn.setDoOutput(true);
                try (java.io.OutputStream out = conn.getOutputStream()) { out.write(body); }
            }
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) throw new HttpFailure(status);
            try (InputStream in = conn.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    if (out.size() + read > MAX_BYTES) throw new java.io.IOException("Backup response too large");
                    out.write(buffer, 0, read);
                }
                return out.toByteArray();
            }
        } finally { conn.disconnect(); }
    }

    private static final class HttpFailure extends java.io.IOException {
        final int status;
        HttpFailure(int status) { super("HTTP-" + status); this.status = status; }
    }

    private JSONObject pendingUpload(AtomicFile journal, FirebaseUser user,
                                     String folder, String contentHash, String archive, JSONObject counts, String token) throws Exception {
        if (journal.getBaseFile().exists()) {
            JSONObject operation = json(journal.readFully());
            if (!user.getUid().equals(operation.getString("uid")) || !folder.equals(operation.getString("folder"))
                || !contentHash.equals(operation.getString("contentHash"))) {
                throw new java.io.IOException("Pending upload owner mismatch");
            }
            return operation;
        }
        JSONObject ids = json(driveRequest(DRIVE + "/generateIds?count=1&space=drive", "GET", token, null, null));
        String id = ids.getJSONArray("ids").getString(0);
        if (!id.matches("[A-Za-z0-9_-]+")) throw new java.io.IOException("Invalid reserved Drive ID");
        JSONObject operation = new JSONObject().put("id", id).put("uid", user.getUid()).put("folder", folder)
            .put("contentHash", contentHash).put("archive", archive).put("sha256", sha256(utf8(archive)))
            .put("counts", counts);
        FileOutputStream stream = journal.startWrite();
        try {
            stream.write(utf8(operation.toString()));
            journal.finishWrite(stream);
        } catch (Exception failure) {
            journal.failWrite(stream);
            throw failure;
        }
        return operation;
    }

    private static JSONObject archiveProperties(JSONObject operation, boolean verified) throws Exception {
        JSONObject archive = new JSONObject(operation.getString("archive"));
        JSONObject backup = archive.getJSONObject("backup");
        JSONObject properties = new JSONObject().put("segodnyaBackup", "1")
            .put("backupId", backup.getString("id")).put("backupCreatedAt", backup.getString("createdAt"))
            .put("sha256", archive.getJSONObject("integrity").getString("sha256"))
            .put("version", archive.getString("version")).put("contentHash", operation.getString("contentHash"))
            .put("verified", verified ? "true" : "pending").put("operationId", operation.getString("id"))
            .put("fileSha256", operation.getString("sha256")).put("backgroundWorker", "1");
        JSONObject counts = operation.getJSONObject("counts");
        for (String key : new String[]{"tasks", "taskSteps", "taskSubsteps", "taskTombstones", "organizerEntities",
            "categories", "assignments", "notes", "reminders", "occurrences", "calendarEvents"}) {
            int count = counts.getInt(key);
            if (count < 0) throw new IllegalArgumentException("Negative archive count");
            properties.put("count_" + key, String.valueOf(count));
        }
        return properties;
    }

    private boolean checkUploaded(String token, String id, String folder, String sha, String contentHash) throws Exception {
        JSONObject file;
        try {
            file = json(driveRequest(DRIVE + "/" + Uri.encode(id) + "?fields=id,parents,trashed,appProperties", "GET", token, null, null));
        } catch (HttpFailure error) {
            if (error.status == 404) return false;
            throw error;
        }
        JSONObject properties = file.getJSONObject("appProperties");
        if (file.optBoolean("trashed") || !id.equals(file.optString("id"))
            || !folder.equals(file.getJSONArray("parents").optString(0))
            || !id.equals(properties.optString("operationId")) || !sha.equals(readbackHash(properties))
            || !contentHash.equals(properties.optString("contentHash"))) {
            throw new java.io.IOException("Reserved Drive file has unexpected metadata");
        }
        return true;
    }

    private static byte[] utf8(String value) { return value.getBytes(StandardCharsets.UTF_8); }
    private static JSONObject json(byte[] value) throws Exception { return new JSONObject(new String(value, StandardCharsets.UTF_8)); }

    protected static String sha256(byte[] value) throws Exception {
        StringBuilder result = new StringBuilder(64);
        for (byte item : MessageDigest.getInstance("SHA-256").digest(value)) {
            result.append(Character.forDigit((item >>> 4) & 15, 16)).append(Character.forDigit(item & 15, 16));
        }
        return result.toString();
    }

    private byte[] driveRequest(String address, String method, String token, String contentType, byte[] body) throws Exception {
        // WorkManager still enforces CONNECTED. Use the same app network as the
        // normal Drive transport rather than pinning the socket to a job network.
        try {
            return request(address, method, token, contentType, body, null);
        } catch (java.net.UnknownHostException error) {
            android.net.Network jobNetwork = android.os.Build.VERSION.SDK_INT >= 28 ? getNetwork() : null;
            if (jobNetwork == null || !"GET".equals(method)) throw error;
            return request(address, method, token, contentType, body, jobNetwork);
        }
    }

    private JSONArray search(String token, String query) throws Exception {
        String url = DRIVE + "?fields=files(id,appProperties)&q=" + Uri.encode(query);
        return json(driveRequest(url, "GET", token, null, null)).getJSONArray("files");
    }

    private String folder(String token) throws Exception {
        JSONArray files = search(token, "trashed=false and name='" + folderName() + "' and mimeType='" + FOLDER_TYPE
            + "' and appProperties has {key='segodnyaBackupFolder' and value='1'}");
        if (files.length() > 0) return files.getJSONObject(0).getString("id");
        JSONObject metadata = new JSONObject().put("name", folderName()).put("mimeType", FOLDER_TYPE)
            .put("appProperties", new JSONObject().put("segodnyaBackupFolder", "1"));
        return json(driveRequest(DRIVE + "?fields=id", "POST", token, "application/json", utf8(metadata.toString()))).getString("id");
    }

    @NonNull @Override public Result doWork() {
        if (!BackupOperationLock.tryAcquire()) return report("waiting-for-backup-lock", Result.retry());
        Context context = getApplicationContext();
        boolean startedWithoutWebView = !webViewPresent();
        String phase = "snapshot";
        try {
            report("running", Result.success());
            JSONObject envelope;
            synchronized (FILE_LOCK) { envelope = json(artifact(context).readFully()); }
            FirebaseUser current = currentUser(context);
            if (!valid(context, envelope, current)) return report("snapshot-invalidated", Result.success());
            String proof = envelope.getString("cloudHash");
            String contentHash = envelope.getString("contentHash");
            if (!proof.equals(cloudStateHash(current))) return report("cloud-changed", Result.success());

            String subject = current.getProviderData().stream().filter(item -> "google.com".equals(item.getProviderId()))
                .map(item -> item.getUid()).findFirst().orElse("");
            phase = "drive-authorization";
            AuthorizationRequest scopes = AuthorizationRequest.builder().setRequestedScopes(Arrays.asList(
                new Scope("openid"), new Scope("email"), new Scope("https://www.googleapis.com/auth/drive.file"))).build();
            var authorization = Tasks.await(Identity.getAuthorizationClient(context).authorize(scopes), 20, TimeUnit.SECONDS);
            String token = authorization.getAccessToken();
            if (authorization.hasResolution() || token == null) return report("drive-consent-required", Result.success());
            phase = "drive-identity";
            JSONObject identity = json(driveRequest("https://openidconnect.googleapis.com/v1/userinfo", "GET", token, null, null));
            if (subject.isEmpty() || !subject.equals(identity.optString("sub"))) {
                return report("drive-account-mismatch", Result.success());
            }

            phase = "drive-folder";
            String folder = folder(token);
            if (!folder.matches("[A-Za-z0-9_-]+")) throw new java.io.IOException("Invalid folder ID");
            phase = "drive-reconcile";
            String rotation = BackupAttemptLedger.rotatingFile(context, current.getUid(), contentHash);
            String removed = "";
            if (!rotation.isEmpty()) {
                try {
                    driveRequest(DRIVE + "/" + Uri.encode(rotation) + "?fields=id", "GET", token, null, null);
                } catch (HttpFailure error) {
                    if (error.status != 404) throw error;
                    BackupAttemptLedger.confirmRotation(context, rotation);
                    removed = rotation;
                }
            }
            AtomicFile journal = new AtomicFile(new File(context.getFilesDir(),
                journalPrefix() + sha256(utf8(current.getUid() + ":" + folder + ":" + contentHash)) + ".json"));
            String fileId, expectedHash;
            boolean recovered = false;
            JSONArray duplicates = search(token, "trashed=false and '" + folder + "' in parents"
                    + " and appProperties has {key='segodnyaBackup' and value='1'}"
                    + " and appProperties has {key='contentHash' and value='" + contentHash + "'}");
            JSONObject existing = null;
            boolean unverifiedExists = false;
            for (int index = 0; index < duplicates.length(); index++) {
                JSONObject candidate = duplicates.getJSONObject(index);
                if (removed.equals(candidate.getString("id"))) continue;
                if ("true".equals(candidate.getJSONObject("appProperties").optString("verified"))) {
                    existing = candidate;
                    break;
                }
                unverifiedExists = true;
            }
            boolean duplicate = existing != null;
            if (!duplicate && unverifiedExists && !journal.getBaseFile().exists()) {
                return report("pending-archive-awaiting-verification", Result.retry());
            }
            if (duplicate) {
                fileId = existing.getString("id");
                expectedHash = readbackHash(existing.getJSONObject("appProperties"));
                if (!expectedHash.matches("[a-f0-9]{64}")) return report("existing-archive-needs-verification", Result.success());
            } else {
                JSONObject operation = pendingUpload(journal, current, folder, contentHash, envelope.getString("archive"),
                    envelope.getJSONObject("counts"), token);
                fileId = operation.getString("id");
                expectedHash = operation.getString("sha256");
                recovered = checkUploaded(token, fileId, folder, expectedHash, contentHash);
                if (!recovered) {
                    JSONObject metadata = new JSONObject().put("id", fileId)
                        .put("name", "Segodnya-" + contentHash.substring(0, 12) + ".json")
                        .put("parents", new JSONArray().put(folder)).put("mimeType", "application/json")
                        .put("appProperties", archiveProperties(operation, false));
                    String boundary = "segodnya" + java.util.UUID.randomUUID().toString().replace("-", "");
                    String body = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + metadata
                        + "\r\n--" + boundary + "\r\nContent-Type: application/json\r\n\r\n" + operation.getString("archive") + "\r\n--" + boundary + "--\r\n";
                    if (!proof.equals(cloudStateHash(current))) return report("cloud-changed-before-upload", Result.success());
                    if (!valid(context, envelope, currentUser(context))) {
                        return report("snapshot-invalidated", Result.success());
                    }
                    phase = "drive-upload";
                    if (!BackupAttemptLedger.reserve(context, current.getUid(), fileId, contentHash)) {
                        return report("daily-limit", Result.success());
                    }
                    try {
                        JSONObject uploaded = json(driveRequest("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
                            "POST", token, "multipart/related; boundary=" + boundary, utf8(body)));
                        if (!fileId.equals(uploaded.getString("id"))) throw new java.io.IOException("Drive did not use the reserved file ID");
                        if (discardUploadResponse(context)) {
                            return report("response-lost-after-upload", Result.retry());
                        }
                    } catch (HttpFailure error) {
                        if (error.status != 409 || !checkUploaded(token, fileId, folder, expectedHash, contentHash)) throw error;
                        recovered = true;
                    }
                }
            }
            phase = "drive-readback";
            byte[] readback = driveRequest(DRIVE + "/" + Uri.encode(fileId) + "?alt=media", "GET", token, null, null);
            if (!expectedHash.equals(sha256(readback))) return report("drive-hash-mismatch", Result.failure());
            if (!proof.equals(cloudStateHash(current))) return report("cloud-changed-during-upload", Result.success());
            if (!valid(context, envelope, currentUser(context))) {
                return report("snapshot-changed-during-upload", Result.success());
            }
            if (!duplicate) {
                // Keep the durable journal until Drive confirms the common history marker.
                JSONObject verified = new JSONObject().put("appProperties", new JSONObject().put("verified", "true"));
                JSONObject updated = json(driveRequest(DRIVE + "/" + Uri.encode(fileId) + "?fields=id,appProperties",
                    "PATCH", token, "application/json", utf8(verified.toString())));
                if (!fileId.equals(updated.optString("id")) || !"true".equals(updated.getJSONObject("appProperties").optString("verified"))) {
                    throw new java.io.IOException("Drive did not confirm archive verification");
                }
            }
            synchronized (CONTROL_LOCK) {
                synchronized (OrganizerAlarms.class) {
                    if (!valid(context, envelope, currentUser(context))) {
                        return report("snapshot-changed-during-upload", Result.success());
                    }
                    String outcome = recovered ? "recovered-and-verified" : duplicate ? "verified-existing" : "uploaded-and-verified";
                    boolean committed = control(context).edit().putLong("verifiedAt", System.currentTimeMillis())
                        .putString("fileHash", expectedHash).putString("workerStatus", outcome)
                        .putBoolean("verifiedWithoutWebView", startedWithoutWebView && !webViewPresent()).commit();
                    if (committed) {
                        BackupAttemptLedger.verified(context, current.getUid(), fileId, contentHash);
                        journal.delete();
                    }
                    return committed ? Result.success() : Result.retry();
                }
            }
        } catch (Exception error) {
            return report("worker-error:" + phase + ":" + error.getClass().getSimpleName(), getRunAttemptCount() < 2 ? Result.retry() : Result.failure());
        } finally { BackupOperationLock.release(); }
    }
}
