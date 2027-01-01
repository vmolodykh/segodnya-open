package com.segodnya.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;

@CapacitorPlugin(name = "BackupOperation")
public final class BackupOperationPlugin extends Plugin {
    private static final int MAX_BYTES = 51 * 1024 * 1024;
    private String owner;
    private int requests;
    private boolean closing;
    private boolean destroyed;

    @PluginMethod public synchronized void tryAcquire(PluginCall call) {
        if (destroyed || owner != null || !BackupOperationLock.tryAcquire()) {
            call.resolve(new JSObject());
            return;
        }
        closing = false;
        owner = UUID.randomUUID().toString();
        call.resolve(new JSObject().put("lease", owner));
    }

    private void finishIfIdle() {
        if (owner != null && closing && requests == 0) {
            owner = null;
            BackupOperationLock.release();
        }
    }

    @PluginMethod public synchronized void release(PluginCall call) {
        if (owner != null && owner.equals(call.getString("lease"))) {
            closing = true;
            finishIfIdle();
        }
        call.resolve();
    }

    @PluginMethod public synchronized void reserveAttempt(PluginCall call) {
        if (owner == null || closing || !owner.equals(call.getString("lease"))) {
            call.reject("Backup operation is no longer active");
            return;
        }
        try {
            boolean allowed = BackupAttemptLedger.reserve(getContext(), call.getString("uid", ""), call.getString("id", ""), call.getString("contentHash", ""));
            call.resolve(new JSObject().put("allowed", allowed));
        } catch (IllegalArgumentException | IllegalStateException error) {
            call.reject("Не удалось зарегистрировать попытку резервирования.");
        }
    }

    @PluginMethod public synchronized void confirmAttempt(PluginCall call) {
        if (owner == null || closing || !owner.equals(call.getString("lease"))) {
            call.reject("Backup operation is no longer active");
            return;
        }
        try {
            BackupAttemptLedger.verified(getContext(), call.getString("uid", ""), call.getString("id", ""), call.getString("contentHash", ""));
            call.resolve();
        } catch (IllegalStateException error) { call.reject("Не удалось подтвердить резервную копию."); }
    }

    @PluginMethod public synchronized void rotationFile(PluginCall call) {
        if (owner == null || closing || !owner.equals(call.getString("lease"))) {
            call.reject("Backup operation is no longer active");
            return;
        }
        String id = BackupAttemptLedger.rotatingFile(getContext(), call.getString("uid", ""), call.getString("contentHash", ""));
        call.resolve(new JSObject().put("id", id));
    }

    @Override protected synchronized void handleOnDestroy() {
        destroyed = true;
        closing = true;
        finishIfIdle();
        super.handleOnDestroy();
    }

    @PluginMethod public synchronized void request(PluginCall call) {
        if (owner == null || closing || !owner.equals(call.getString("lease"))) {
            call.reject("Backup operation is no longer active");
            return;
        }
        requests++;
        new Thread(() -> {
            try {
                JSObject result = execute(call);
                call.resolve(result);
            } catch (Exception failure) {
                call.reject("Drive transport: " + failure.getClass().getSimpleName());
            } finally {
                synchronized (this) {
                    requests--;
                    finishIfIdle();
                }
            }
        }, "segodnya-drive-request").start();
    }

    private JSObject execute(PluginCall call) throws Exception {
        URL url = new URL(call.getString("url", ""));
        String path = url.getPath();
        String method = call.getString("method", "GET");
        if (!"https".equals(url.getProtocol()) || !"www.googleapis.com".equals(url.getHost())
            || url.getUserInfo() != null || (url.getPort() != -1 && url.getPort() != 443)
            || !(path.startsWith("/drive/v3/") || path.startsWith("/upload/drive/v3/"))
            || !Set.of("GET", "POST", "PATCH", "DELETE").contains(method)) {
            throw new IllegalArgumentException("Unsupported Drive request");
        }
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        try {
            String archiveId = path.matches("/drive/v3/files/[A-Za-z0-9_-]+")
                ? path.substring("/drive/v3/files/".length()) : "";
            if (!archiveId.isEmpty() && "DELETE".equals(method)) {
                BackupAttemptLedger.beginRotation(getContext(), archiveId);
            }
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setRequestMethod(method);
            connection.setRequestProperty("Authorization", call.getString("authorization", ""));
            String contentType = call.getString("contentType");
            if (contentType != null) connection.setRequestProperty("Content-Type", contentType);
            String body = call.getString("body");
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > MAX_BYTES) throw new IllegalArgumentException("Archive too large");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                try (var out = connection.getOutputStream()) { out.write(bytes); }
            }
            int status = connection.getResponseCode();
            if (!archiveId.isEmpty() && (("DELETE".equals(method) && (status == 200 || status == 204))
                || ("GET".equals(method) && status == 404))) {
                BackupAttemptLedger.confirmRotation(getContext(), archiveId);
            }
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                if (in != null) {
                    byte[] buffer = new byte[8192];
                    int count;
                    while ((count = in.read(buffer)) != -1) {
                        if (out.size() + count > MAX_BYTES) throw new java.io.IOException("Response too large");
                        out.write(buffer, 0, count);
                    }
                }
                return new JSObject().put("status", status).put("body", out.toString("UTF-8"));
            }
        } finally {
            connection.disconnect();
        }
    }
}
