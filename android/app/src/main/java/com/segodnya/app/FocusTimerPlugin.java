package com.segodnya.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import android.content.Intent;

@CapacitorPlugin(name = "FocusTimer")
public final class FocusTimerPlugin extends Plugin {
    @PluginMethod public void state(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                JSONObject current = FocusTimerReceiver.read(getContext());
                long since = current.optLong("runningSince", -1), limit = current.optLong("limit", -1);
                if (!current.has("endedAt") && since >= 0 && limit >= 0
                        && System.currentTimeMillis() >= since + limit - current.optLong("elapsed")) {
                    new FocusTimerReceiver().onReceive(getContext(), new Intent("expire")
                        .putExtra("id", current.optString("id")).putExtra("revision", current.optLong("revision")));
                    current = FocusTimerReceiver.read(getContext());
                }
                String action = call.getString("action", "");
                // Small JSON integers arrive as Integer, which PluginCall.getLong rejects.
                long expected = call.getData().optLong("expected", -1L);
                if (("toggle".equals(action) || "stop".equals(action) || "discard".equals(action))
                        && current.optLong("revision") == expected
                        && current.optString("id").equals(call.getString("id", ""))) {
                    new FocusTimerReceiver().onReceive(getContext(), new Intent(action)
                        .putExtra("id", current.optString("id")).putExtra("revision", current.optLong("revision")));
                    current = FocusTimerReceiver.read(getContext());
                }
                if (call.getBoolean("acknowledge", false) && current.optLong("revision") == expected
                        && current.optString("owner").equals(call.getString("owner", ""))) {
                    current.remove("completed");
                    FocusTimerReceiver.write(getContext(), current);
                }
                JSObject next = call.getObject("next");
                if (next != null && current.optLong("revision") == expected) {
                    if (current.has("completed") && !next.has("completed")) {
                        throw new IllegalStateException("Unacknowledged Focus history");
                    }
                    if (current.optString("id").equals(next.optString("id")) && current.has("transitionBudget")) {
                        next.put("transitionBudget", current.optInt("transitionBudget"));
                    }
                    next.put("revision", current.optLong("revision") + 1);
                    FocusTimerReceiver.write(getContext(), next);
                    current = next;
                }
                call.resolve(new JSObject(current.toString()));
            } catch (Exception error) {
                call.reject("Не удалось обновить таймер Android", error);
            }
        });
    }
}
