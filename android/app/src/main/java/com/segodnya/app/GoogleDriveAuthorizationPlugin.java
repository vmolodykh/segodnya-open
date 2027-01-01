package com.segodnya.app;

import android.app.PendingIntent;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import java.util.ArrayList;
import java.util.List;

/** Requests short-lived Drive access tokens. Tokens are returned to memory only and never persisted. */
@CapacitorPlugin(name = "GoogleDriveAuthorization")
public class GoogleDriveAuthorizationPlugin extends Plugin {
    @PluginMethod
    public void requestAccessToken(PluginCall call) {
        List<Scope> scopes = new ArrayList<>();
        try {
            com.getcapacitor.JSArray requested = call.getArray("scopes");
            if (requested == null || requested.length() == 0) throw new IllegalArgumentException("Missing OAuth scopes");
            for (Object rawScope : requested.toList()) {
                if (!(rawScope instanceof String)) throw new IllegalArgumentException("OAuth scope must be text");
                String scope = (String) rawScope;
                if (scope == null || !(scope.equals("openid") || scope.equals("email") || scope.equals("https://www.googleapis.com/auth/drive.file"))) {
                    throw new IllegalArgumentException("Unsupported OAuth scope");
                }
                scopes.add(new Scope(scope));
            }
        } catch (Exception error) {
            call.reject("Не удалось подготовить разрешения Google Диска");
            return;
        }
        AuthorizationRequest request = AuthorizationRequest.builder().setRequestedScopes(scopes).build();
        Identity.getAuthorizationClient(getContext()).authorize(request)
            .addOnSuccessListener(result -> deliverAuthorization(call, result, Boolean.TRUE.equals(call.getBoolean("allowInteraction"))))
            .addOnFailureListener(error -> call.reject("Не удалось получить разрешение Google Диска"));
    }

    private void deliverAuthorization(PluginCall call, AuthorizationResult result, boolean allowInteraction) {
        if (result.hasResolution()) {
            if (!allowInteraction) {
                JSObject response = new JSObject();
                response.put("needsUserAction", true);
                call.resolve(response);
                return;
            }
            PendingIntent pendingIntent = result.getPendingIntent();
            if (pendingIntent == null) {
                call.reject("Google запросил подтверждение, но не вернул окно авторизации");
                return;
            }
            Intent intent = new Intent(getContext(), GoogleDriveAuthorizationActivity.class);
            intent.putExtra(GoogleDriveAuthorizationActivity.EXTRA_PENDING_INTENT, pendingIntent);
            startActivityForResult(call, intent, "authorizationResult");
            return;
        }
        resolveToken(call, result);
    }

    @ActivityCallback
    private void authorizationResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null) {
            call.reject("Авторизация Google Диска отменена");
            return;
        }
        try {
            AuthorizationResult authorization = Identity.getAuthorizationClient(getContext()).getAuthorizationResultFromIntent(result.getData());
            deliverAuthorization(call, authorization, false);
        } catch (Exception error) {
            call.reject("Не удалось завершить авторизацию Google Диска");
        }
    }

    private void resolveToken(PluginCall call, AuthorizationResult result) {
        String accessToken = result.getAccessToken();
        if (accessToken == null || accessToken.isEmpty()) {
            call.reject("Google не выдал токен доступа к Диску");
            return;
        }
        JSObject response = new JSObject();
        response.put("accessToken", accessToken);
        response.put("needsUserAction", false);
        call.resolve(response);
    }
}
