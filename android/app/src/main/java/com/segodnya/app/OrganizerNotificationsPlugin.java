package com.segodnya.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

@CapacitorPlugin(name = "OrganizerNotifications")
public class OrganizerNotificationsPlugin extends Plugin {
    private static java.lang.ref.WeakReference<OrganizerNotificationsPlugin> active =
        new java.lang.ref.WeakReference<>(null);

    @Override public void load() {
        active = new java.lang.ref.WeakReference<>(this);
        HabitNotificationSyncWorker.schedule(getContext());
    }

    @Override protected void handleOnDestroy() {
        if (active.get() == this) active.clear();
        super.handleOnDestroy();
    }

    static void actionQueued() {
        OrganizerNotificationsPlugin plugin = active.get();
        if (plugin != null) plugin.notifyListeners("actionQueued", new JSObject());
    }
    @PluginMethod public void replaceSchedules(PluginCall call) {
        try {
            JSONArray reminders = call.getArray("reminders");
            if (reminders == null || reminders.length() > 5000) throw new Exception("Неверный список напоминаний");
            OrganizerAlarms.replace(getContext(), call.getString("scope", "guest"), reminders);
            status(call);
        } catch (Exception error) { call.reject("Не удалось сохранить системное расписание: " + error.getMessage()); }
    }
    @PluginMethod public void status(PluginCall call) {
        try { call.resolve(JSObject.fromJSONObject(OrganizerAlarms.diagnostics(getContext()))); }
        catch (Exception error) { call.reject("Не удалось прочитать состояние уведомлений"); }
    }
    @PluginMethod public void fullScreenAlarmAccess(PluginCall call) {
        android.app.NotificationManager manager = getContext().getSystemService(android.app.NotificationManager.class);
        boolean available = android.os.Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent();
        if (!available && call.getBoolean("openSettings", false)) {
            try {
                getActivity().startActivity(new android.content.Intent(
                    android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    android.net.Uri.parse("package:" + getContext().getPackageName())));
            } catch (android.content.ActivityNotFoundException error) {
                call.reject("Настройки полноэкранных уведомлений недоступны");
                return;
            }
        }
        JSObject result = new JSObject();
        result.put("available", available);
        call.resolve(result);
    }

    @PluginMethod public void authorizeAction(PluginCall call) {
        JSObject result = new JSObject();
        result.put("allowed", OrganizerAlarms.authorizeAction(getContext(), call.getString("scope", ""),
            call.getString("id", ""), call.getString("at", ""), call.getString("action", ""), call.getString("proof", "")));
        call.resolve(result);
    }
    @PluginMethod public void dismissOccurrence(PluginCall call) {
        OrganizerAlarms.dismissOccurrence(getContext(), call.getString("id", ""));
        call.resolve();
    }
    @PluginMethod public void queuedActions(PluginCall call) {
        JSObject response = new JSObject();
        String scope = call.getString("scope", "");
        response.put("actions", OrganizerAlarms.queuedActions(getContext(), scope));
        response.put("nativeHabitSync", HabitNotificationSyncWorker.canSync(getContext(), scope));
        call.resolve(response);
    }
    @PluginMethod public void acknowledgeAction(PluginCall call) {
        JSObject response = new JSObject();
        response.put("saved", OrganizerAlarms.acknowledgeAction(getContext(), call.getString("scope", ""), call.getString("key", "")));
        call.resolve(response);
    }
}
