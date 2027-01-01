package com.segodnya.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class OrganizerAlarmReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if ("com.segodnya.app.REMINDER_ACTION".equals(intent.getAction())) {
            OrganizerAlarms.queueAction(context, intent.getData(), intent.getIntExtra("snoozeMinutes", 0));
        } else if ("com.segodnya.app.ORGANIZER_ALARM".equals(intent.getAction())) {
            OrganizerAlarms.fire(context, intent.getStringExtra("reminderId"), intent.getLongExtra("at", -1));
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            OrganizerAlarms.recoverAlarms(context);
            HabitNotificationSyncWorker.schedule(context);
        } else {
            OrganizerAlarms.rescheduleAll(context);
        }
    }
}
