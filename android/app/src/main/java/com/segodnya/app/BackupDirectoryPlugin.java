package com.segodnya.app;

import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.activity.result.ActivityResult;

@CapacitorPlugin(name = "BackupDirectory")
public final class BackupDirectoryPlugin extends Plugin {
    private static final int ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    @PluginMethod public void choose(PluginCall call) {
        var user = BackupAccountPlugin.confirmedUser(getContext());
        if (user == null || !user.getUid().equals(call.getString("uid"))) {
            call.reject("Подтвердите аккаунт приложения.");
            return;
        }
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(ACCESS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), "folderResult");
    }

    @ActivityCallback private void folderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (data == null || data.getData() == null) { call.resolve(); return; }
        var user = BackupAccountPlugin.confirmedUser(getContext());
        if (user == null || !user.getUid().equals(call.getString("uid"))) {
            call.reject("Аккаунт приложения изменился.");
            return;
        }
        Uri tree = data.getData();
        try {
            if (!DocumentsContract.isTreeUri(tree) || (data.getFlags() & ACCESS) != ACCESS) {
                throw new IllegalStateException("Folder grant missing");
            }
            getContext().getContentResolver().takePersistableUriPermission(tree, ACCESS);
            if (!LocalBackupWorker.settings(getContext(), user.getUid()).edit().putString("folder", tree.toString()).commit()) {
                throw new IllegalStateException("Folder was not saved");
            }
            status(call);
        } catch (Exception error) { call.reject("Не удалось сохранить доступ к выбранной папке."); }
    }

    @PluginMethod public void status(PluginCall call) {
        var user = BackupAccountPlugin.confirmedUser(getContext());
        if (user == null || !user.getUid().equals(call.getString("uid"))) {
            call.resolve(new JSObject());
            return;
        }
        var prefs = LocalBackupWorker.settings(getContext(), user.getUid());
        String folder = prefs.getString("folder", "");
        if (folder.isEmpty()) { call.resolve(new JSObject()); return; }
        Uri tree = Uri.parse(folder);
        call.resolve(new JSObject().put("location", DocumentsContract.getTreeDocumentId(tree))
            .put("available", LocalBackupWorker.hasGrant(getContext(), tree))
            .put("automatic", prefs.getBoolean("automatic", false))
            .put("limit", prefs.getInt("limit", 8)).put("hours", prefs.getInt("hours", 6)).put("status", prefs.getString("status", "")));
    }

    @PluginMethod public void configure(PluginCall call) {
        var user = BackupAccountPlugin.confirmedUser(getContext());
        if (user == null || !user.getUid().equals(call.getString("uid"))) {
            call.reject("Подтвердите аккаунт приложения.");
            return;
        }
        boolean automatic = call.getBoolean("automatic", false);
        int hours = call.getInt("hours", 6);
        int limit = call.getInt("limit", 8);
        if (limit < 1 || limit > 100) { call.reject("Укажите число копий от 1 до 100."); return; }
        if (hours != 6 && hours != 12 && hours != 24) { call.reject("Недопустимый интервал."); return; }
        var prefs = LocalBackupWorker.settings(getContext(), user.getUid());
        if (automatic && prefs.getString("folder", "").isEmpty()) { call.reject("Выберите папку."); return; }
        if (!prefs.edit().putBoolean("automatic", automatic).putInt("hours", hours).putInt("limit", limit).commit()) {
            call.reject("Настройка не сохранилась."); return;
        }
        LocalBackupWorker.schedule(getContext(), user.getUid(), automatic, hours);
        status(call);
    }

    @PluginMethod public void open(PluginCall call) {
        var user = BackupAccountPlugin.confirmedUser(getContext());
        if (user == null || !user.getUid().equals(call.getString("uid"))) { call.reject("Подтвердите аккаунт."); return; }
        String folder = LocalBackupWorker.settings(getContext(), user.getUid()).getString("folder", "");
        if (folder.isEmpty()) { call.reject("Выберите папку."); return; }
        Uri tree = Uri.parse(folder);
        try {
            Uri document = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(document, DocumentsContract.Document.MIME_TYPE_DIR).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        } catch (Exception error) { call.reject("Эта папка открывается через системное приложение «Файлы»."); }
    }

    @PluginMethod public void run(PluginCall call) {
        var user = BackupAccountPlugin.confirmedUser(getContext());
        if (user == null || !user.getUid().equals(call.getString("uid"))) {
            call.reject("Подтвердите аккаунт приложения."); return;
        }
        boolean interruptWrite = "com.segodnya.backuptest".equals(getContext().getPackageName()) && call.getBoolean("interruptWrite", false);
        LocalBackupWorker.runOnce(getContext(), user.getUid(), interruptWrite);
        call.resolve();
    }
}
