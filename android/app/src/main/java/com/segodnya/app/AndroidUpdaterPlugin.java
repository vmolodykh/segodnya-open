package com.segodnya.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "AndroidUpdater")
public class AndroidUpdaterPlugin extends Plugin {
    private static final String RELEASE_MANIFEST_URL = "https://app.segodnya.example/release.json";
    private static final long MAX_DOWNLOAD_BYTES = 150L * 1024L * 1024L;
    private static final long MAX_APK_BYTES = 150L * 1024L * 1024L;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelled = new AtomicBoolean(false);

    @PluginMethod public void cancelDownload(PluginCall call) { cancelled.set(true); call.resolve(); }

    /** Fetch the release manifest natively: Capacitor's WebView origin cannot CORS-fetch Firebase Hosting. */
    @PluginMethod public void getReleaseManifest(PluginCall call) {
        EXECUTOR.execute(() -> {
            HttpURLConnection connection = null;
            try {
                URL url = new URL(RELEASE_MANIFEST_URL);
                if (!"https".equals(url.getProtocol()) || !"app.segodnya.example".equals(url.getHost()))
                    throw new Exception("Адрес сервера обновлений не прошёл проверку.");
                connection = (HttpURLConnection) url.openConnection();
                connection.setConnectTimeout(12_000); connection.setReadTimeout(15_000);
                connection.setInstanceFollowRedirects(false);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Cache-Control", "no-cache, no-store");
                connection.setRequestProperty("Pragma", "no-cache");
                int status = connection.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) throw new Exception("Сервер обновлений временно недоступен.");
                long length = connection.getContentLengthLong();
                if (length > 1024 * 1024) throw new Exception("Ответ сервера обновлений слишком большой.");
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                try (InputStream input = connection.getInputStream()) {
                    byte[] buffer = new byte[8192]; int count;
                    while ((count = input.read(buffer)) != -1) {
                        if (output.size() + count > 1024 * 1024) throw new Exception("Ответ сервера обновлений слишком большой.");
                        output.write(buffer, 0, count);
                    }
                }
                JSONObject manifest = new JSONObject(output.toString(StandardCharsets.UTF_8.name()));
                String version = manifest.optString("versionName", "");
                String packageName = manifest.optString("packageName", "");
                String apkUrl = manifest.optString("androidApkUrl", "");
                String checksum = manifest.optString("androidApkSha256", "");
                String signer = manifest.optString("signerSha256", "");
                int versionCode = manifest.optInt("versionCode", 0);
                long apkSize = manifest.optLong("androidApkSize", 0);
                if (!version.matches("\\d+\\.\\d+\\.\\d+") || versionCode < 1 || !"com.segodnya.app".equals(packageName)
                        || !UpdateIntegrity.allowedAddress(apkUrl) || !checksum.matches("(?i)[a-f0-9]{64}")
                        || !signer.matches("(?i)[a-f0-9]{64}") || apkSize < 1 || apkSize > MAX_APK_BYTES)
                    throw new Exception("Манифест обновления не прошёл проверку безопасности.");
                call.resolve(JSObject.fromJSONObject(manifest));
            } catch (Exception error) {
                String raw = error.getMessage();
                String message = error instanceof java.io.IOException
                        ? "Не удалось связаться с сервером обновлений. Проверьте интернет и повторите попытку."
                        : (raw != null && raw.matches("^(Адрес|Ответ|Сервер|Манифест|Нет связи).*")
                            ? raw : "Не удалось проверить обновление. Повторите попытку.");
                call.reject(message, error);
            } finally { if (connection != null) connection.disconnect(); }
        });
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        String address = call.getString("url");
        String expectedSha256 = call.getString("expectedSha256");
        if (!isAllowedAddress(address)) {
            call.reject("Ссылка на обновление не распознана.");
            return;
        }
        if (expectedSha256 == null || !expectedSha256.matches("(?i)^[0-9a-f]{64}$")) {
            call.reject("Контрольная сумма обновления имеет неверный формат.");
            return;
        }
        final int expectedVersionCode = call.getInt("expectedVersionCode", 0);
        final String expectedVersionName = call.getString("expectedVersionName");
        if (expectedVersionCode <= 0 || expectedVersionName == null || !expectedVersionName.matches("\\d+\\.\\d+\\.\\d+")) {
            call.reject("Манифест обновления не содержит корректную версию."); return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            try {
                getActivity().startActivity(settings);
                JSObject result = new JSObject();
                result.put("permissionRequired", true);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Не удалось открыть разрешение на установку приложений.", error);
            }
            return;
        }
        if (!downloading.compareAndSet(false, true)) { call.reject("Обновление уже загружается."); return; }
        cancelled.set(false);
        EXECUTOR.execute(() -> {
            try {
                File apk = downloadAndExtract(address, expectedSha256);
                validateApk(apk, expectedVersionCode, expectedVersionName);
                if (cancelled.get()) throw new Exception("Скачивание отменено.");
                getActivity().runOnUiThread(() -> { if (cancelled.get()) call.reject("Скачивание отменено."); else launchInstaller(call, apk); });
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "Не удалось подготовить обновление." : error.getMessage(), error);
            } finally { downloading.set(false); }
        });
    }

    private boolean isAllowedAddress(String address) {
        return UpdateIntegrity.allowedAddress(address);
    }

    private File downloadAndExtract(String address, String expectedSha256) throws Exception {
        File directory = new File(getContext().getCacheDir(), "android-update");
        if (!directory.exists() && !directory.mkdirs()) throw new Exception("Не удалось подготовить временную папку для обновления.");
        File zipFile = new File(directory, "update.zip");
        File apkFile = new File(directory, "update.apk");
        if (zipFile.exists() && !zipFile.delete()) throw new Exception("Не удалось очистить предыдущий пакет обновления.");
        if (apkFile.exists() && !apkFile.delete()) throw new Exception("Не удалось очистить предыдущий APK.");

        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(45_000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Accept", "application/vnd.android.package-archive, application/zip");
        try {
            int code = connection.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new Exception("Сервер не смог отдать архив обновления.");
            long contentLength = connection.getContentLengthLong();
            if (contentLength > MAX_DOWNLOAD_BYTES) throw new Exception("Архив обновления превышает допустимый размер.");
            if (contentLength > 0 && directory.getUsableSpace() < contentLength + 10L * 1024L * 1024L) throw new Exception("Недостаточно свободного места для APK.");
            try (InputStream input = connection.getInputStream()) {
                copyBounded(input, zipFile, MAX_DOWNLOAD_BYTES);
            }
        } finally {
            connection.disconnect();
        }

        UpdateIntegrity.verify(zipFile, expectedSha256);
        if (address.endsWith(".apk")) {
            if (!zipFile.renameTo(apkFile)) throw new Exception("Не удалось подготовить APK после проверки.");
            return apkFile;
        }

        int apkCount = 0;
        int entryCount = 0;
        try (ZipInputStream archive = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = archive.getNextEntry()) != null) {
                entryCount++;
                if (entryCount > 8) throw new Exception("Архив содержит слишком много файлов.");
                if (entry.isDirectory()) continue;
                apkCount++;
                String name = new File(entry.getName()).getName();
                if (apkCount != 1 || !name.matches("segodnya-android-debug-\\d+\\.\\d+\\.\\d+\\.apk")) {
                    throw new Exception("Архив содержит неизвестные файлы.");
                }
                copyBounded(archive, apkFile, MAX_APK_BYTES);
            }
        }
        if (apkCount != 1 || !apkFile.isFile() || apkFile.length() < 1_000_000) throw new Exception("В архиве не найден корректный APK.");
        return apkFile;
    }

    private void copyBounded(InputStream input, File destination, long limit) throws Exception {
        long total = 0;
        byte[] buffer = new byte[16 * 1024];
        try (BufferedOutputStream output = new BufferedOutputStream(new FileOutputStream(destination))) {
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (cancelled.get()) throw new Exception("Скачивание отменено. Можно повторить попытку.");
                total += count;
                if (total > limit) throw new Exception("Файл обновления превышает допустимый размер.");
                output.write(buffer, 0, count);
                if (total % (128 * 1024) < count) {
                    JSObject progress = new JSObject(); progress.put("downloadedBytes", total);
                    notifyListeners("downloadProgress", progress);
                }
            }
        }
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new BufferedInputStream(new FileInputStream(file))) {
            byte[] buffer = new byte[16 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder result = new StringBuilder(64);
        for (byte value : digest.digest()) result.append(String.format("%02x", value & 0xff));
        return result.toString();
    }

    @SuppressWarnings("deprecation")
    private Signature[] currentSigners(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
            return info.signingInfo.getApkContentsSigners();
        }
        return info.signatures == null ? new Signature[0] : info.signatures;
    }

    private String signerFingerprint(Signature signature) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] bytes = digest.digest(signature.toByteArray());
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format("%02x", value & 0xff));
        return result.toString();
    }

    private boolean sameSigner(PackageInfo installed, PackageInfo archive) throws Exception {
        Signature[] installedSigners = currentSigners(installed);
        Signature[] archiveSigners = currentSigners(archive);
        if (installedSigners.length == 0 || installedSigners.length != archiveSigners.length) return false;
        String[] installedFingerprints = new String[installedSigners.length];
        String[] archiveFingerprints = new String[archiveSigners.length];
        for (int i = 0; i < installedSigners.length; i++) installedFingerprints[i] = signerFingerprint(installedSigners[i]);
        for (int i = 0; i < archiveSigners.length; i++) archiveFingerprints[i] = signerFingerprint(archiveSigners[i]);
        Arrays.sort(installedFingerprints, Comparator.naturalOrder());
        Arrays.sort(archiveFingerprints, Comparator.naturalOrder());
        return Arrays.equals(installedFingerprints, archiveFingerprints);
    }

    @SuppressWarnings("deprecation")
    private void validateApk(File apkFile, int expectedVersionCode, String expectedVersionName) throws Exception {
        PackageManager manager = getContext().getPackageManager();
        int signingFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo archive = manager.getPackageArchiveInfo(apkFile.getAbsolutePath(), signingFlags);
        if (archive == null || !getContext().getPackageName().equals(archive.packageName)) throw new Exception("Этот APK не является приложением «Сегодня».");
        PackageInfo installed = manager.getPackageInfo(getContext().getPackageName(), signingFlags);
        long archiveCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? archive.getLongVersionCode() : archive.versionCode;
        long installedCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? installed.getLongVersionCode() : installed.versionCode;
        if (archiveCode <= installedCode) throw new Exception("В архиве нет более новой версии приложения.");
        if (archiveCode != expectedVersionCode || !expectedVersionName.equals(archive.versionName)) throw new Exception("Версия APK не совпала с опубликованным манифестом.");
        if (!sameSigner(installed, archive)) throw new Exception("Подпись обновления не совпадает с установленным приложением. Установка отменена.");
    }

    private void launchInstaller(PluginCall call, File apkFile) {
        try {
            Uri apkUri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apkFile);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(intent);
            JSObject result = new JSObject();
            result.put("permissionRequired", false);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Не удалось открыть системную установку обновления.", error);
        }
    }
}
