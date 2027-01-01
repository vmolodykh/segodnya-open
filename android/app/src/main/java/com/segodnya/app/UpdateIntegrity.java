package com.segodnya.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.URI;
import java.security.MessageDigest;

public final class UpdateIntegrity {
    public static boolean allowedAddress(String value) {
        if (value == null) return false;
        try {
            URI uri = new URI(value);
            return "https".equals(uri.getScheme()) && ("app.segodnya.example".equals(uri.getHost()) || "downloads.segodnya.example".equals(uri.getHost()))
                && uri.getUserInfo() == null && uri.getPort() == -1 && uri.getQuery() == null && uri.getFragment() == null
                && uri.getPath().matches("/downloads/segodnya-android-\\d+\\.\\d+\\.\\d+\\.(apk|zip)");
        } catch (Exception error) { return false; }
    }
    public static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[16384]; int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder result = new StringBuilder();
        for (byte value : digest.digest()) result.append(String.format("%02x", value & 0xff));
        return result.toString();
    }
    public static void verify(File file, String expected) throws Exception {
        if (expected == null || !expected.matches("(?i)[a-f0-9]{64}") || !sha256(file).equalsIgnoreCase(expected)) throw new Exception("Контрольная сумма APK не совпала. Установка отменена.");
    }
}
