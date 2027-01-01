package com.segodnya.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

public final class ReminderSnoozeActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri data = getIntent().getData();
        if (data == null) { finish(); return; }
        String[] labels = {"5 минут", "10 минут", "15 минут", "30 минут", "1 час", "3 часа", "Завтра"};
        int[] minutes = {5, 10, 15, 30, 60, 180, -1};
        new AlertDialog.Builder(this)
            .setTitle("Отложить напоминание")
            .setItems(labels, (dialog, which) -> {
                if (!OrganizerAlarms.queueAction(this, data, minutes[which])) {
                    Toast.makeText(this, "Не удалось отложить напоминание", Toast.LENGTH_SHORT).show();
                }
                finish();
            })
            .setNegativeButton("Отмена", (dialog, which) -> finish())
            .setOnCancelListener(dialog -> finish())
            .show();
    }
}
