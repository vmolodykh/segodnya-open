package com.segodnya.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class ReminderAlarmActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER);
        int padding = Math.round(24 * getResources().getDisplayMetrics().density);
        content.setPadding(padding, padding, padding, padding);
        addText(content, "Сегодня", 18);
        addText(content, getIntent().getStringExtra("title"), 28);
        addText(content, DateFormat.getTimeFormat(this).format(new java.util.Date(
            getIntent().getLongExtra("when", System.currentTimeMillis()))), 18);
        addAction(content, "Выполнено", getIntent().getParcelableExtra("done"));
        addAction(content, getIntent().getStringExtra("snoozeLabel"), getIntent().getParcelableExtra("snooze"));
        setContentView(content);
    }

    private void addText(LinearLayout content, String value, int size) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setGravity(Gravity.CENTER);
        content.addView(text);
    }

    private void addAction(LinearLayout content, String caption, PendingIntent action) {
        if (action == null) return;
        Button button = new Button(this);
        button.setText(caption);
        button.setOnClickListener(view -> {
            try { action.send(); } catch (PendingIntent.CanceledException ignored) { }
            finish();
        });
        content.addView(button);
    }
}
