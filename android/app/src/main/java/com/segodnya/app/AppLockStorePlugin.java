package com.segodnya.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.util.AtomicFile;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "AppLockStore")
public class AppLockStorePlugin extends Plugin {
    private static final String CONFIG_FILE = "segodnya-app-lock.json";
    private static final int MAX_CONFIG_BYTES = 4096;

    @PluginMethod
    public void load(PluginCall call) {
        File file = new File(getContext().getNoBackupFilesDir(), CONFIG_FILE);
        if (!file.isFile()) {
            JSObject result = new JSObject();
            result.put("canMigrateLegacy", isInstalledUpdate());
            call.resolve(result);
            return;
        }
        try (BufferedInputStream input = new BufferedInputStream(new FileInputStream(file))) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > MAX_CONFIG_BYTES) throw new Exception("Конфигурация блокировки повреждена.");
                output.write(buffer, 0, count);
            }
            JSObject result = new JSObject();
            result.put("config", new JSObject(new String(output.toByteArray(), StandardCharsets.UTF_8)));
            result.put("canMigrateLegacy", false);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Не удалось прочитать настройки блокировки.", error);
        }
    }

    private boolean isInstalledUpdate() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return info.lastUpdateTime > info.firstInstallTime;
        } catch (PackageManager.NameNotFoundException error) {
            return false;
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        JSObject config = call.getObject("config");
        if (config == null) {
            call.reject("Не переданы настройки блокировки.");
            return;
        }
        String method = config.getString("method", "");
        if (!method.equals("password") && !method.equals("pattern") && !method.equals("biometric")) {
            call.reject("Неизвестный способ блокировки.");
            return;
        }
        byte[] bytes = config.toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_CONFIG_BYTES) {
            call.reject("Настройки блокировки слишком большие.");
            return;
        }
        File directory = getContext().getNoBackupFilesDir();
        File destination = new File(directory, CONFIG_FILE);
        AtomicFile atomicFile = new AtomicFile(destination);
        FileOutputStream output = null;
        try {
            output = atomicFile.startWrite();
            output.write(bytes);
            atomicFile.finishWrite(output);
            call.resolve();
        } catch (Exception error) {
            if (output != null) atomicFile.failWrite(output);
            call.reject("Не удалось сохранить настройки блокировки.", error);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        File file = new File(getContext().getNoBackupFilesDir(), CONFIG_FILE);
        if (file.exists() && !file.delete()) {
            call.reject("Не удалось удалить настройки блокировки.");
            return;
        }
        call.resolve();
    }
}
