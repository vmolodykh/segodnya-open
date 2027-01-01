package com.segodnya.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import androidx.activity.result.ActivityResult;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "BackupTestAuth")
public final class BackupTestAuthPlugin extends Plugin {
    private static final String PROJECT = "demo-segodnya-backup-android";
    private FirebaseAuth auth;
    static volatile boolean testWebViewPresent;

    @Override public void load() {
        auth = firebaseAuth(getContext());
        testWebViewPresent = true;
        getBridge().getWebView().addJavascriptInterface(this, "SegodnyaBackupTestFence");
    }

    @Override protected void handleOnDestroy() {
        testWebViewPresent = false;
        super.handleOnDestroy();
    }

    private static FirebaseAuth fixtureAuth;
    static synchronized FirebaseAuth firebaseAuth(android.content.Context context) {
        if (fixtureAuth == null) {
            FirebaseOptions options = new FirebaseOptions.Builder()
                .setProjectId(PROJECT).setApiKey("demo-backup-test-key")
                .setApplicationId("1:123456789:android:backupqa").build();
            FirebaseApp app = FirebaseApp.initializeApp(context, options, "backup-test");
            fixtureAuth = FirebaseAuth.getInstance(app);
            fixtureAuth.useEmulator("127.0.0.1", 9099);
        }
        return fixtureAuth;
    }

    @PluginMethod public void clearFixtureNotifications(PluginCall call) {
        getContext().getSystemService(android.app.NotificationManager.class).cancelAll();
        call.resolve();
    }

    @PluginMethod public void cloudHash(PluginCall call) {
        FirebaseUser user = auth.getCurrentUser();
        if (user == null) { call.reject("Нет нативной тестовой сессии"); return; }
        new Thread(() -> {
            try {
                call.resolve(new JSObject().put("sha256", BackupTestWorker.cloudHash(user)));
            } catch (Exception error) { call.reject(error.getClass().getSimpleName()); }
        }).start();
    }

    @PluginMethod public synchronized void stageArchive(PluginCall call) {
        FirebaseUser user = auth.getCurrentUser();
        if (user == null || !user.getUid().equals(call.getString("uid", ""))) {
            call.reject("Тестовый UID изменился"); return;
        }
        try {
            org.json.JSONObject envelope = new org.json.JSONObject()
                .put("uid", user.getUid())
                .put("generation", call.getData().optLong("generation", -1))
                .put("actionGeneration", call.getData().optLong("actionGeneration", -1))
                .put("cloudHash", call.getString("cloudHash", ""))
                .put("contentHash", call.getString("contentHash", ""))
                .put("counts", call.getData().getJSONObject("counts"))
                .put("archive", call.getString("archive", ""));
            BackupTestWorker.stage(getContext(), envelope);
            BackupTestWorker.schedule(getContext());
            call.resolve();
        } catch (Exception error) { call.reject(error.getMessage()); }
    }

    @PluginMethod public void loseNextUploadResponse(PluginCall call) {
        if (!snapshotControl().edit().putBoolean("qaLoseUploadResponse", true).commit()) {
            call.reject("Could not arm upload fault");
            return;
        }
        call.resolve();
    }
    @PluginMethod public void workerStatus(PluginCall call) {
        call.resolve(new JSObject().put("status", BackupTestWorker.status(getContext())));
    }
    @PluginMethod public synchronized void signIn(PluginCall call) {
        String fixture = call.getString("fixture", "a");
        if (!"a".equals(fixture) && !"b".equals(fixture)) {
            call.reject("Unknown synthetic account");
            return;
        }
        if (!invalidate()) {
            call.reject("Could not invalidate the prior fixture account");
            return;
        }
        String subject = "segodnya-native-backup-" + fixture;
        String credential = new JSObject().put("sub", subject)
            .put("email", subject + "@example.test").put("email_verified", true).toString();
        auth.signInWithCredential(GoogleAuthProvider.getCredential(credential, null))
            .addOnSuccessListener(result -> call.resolve(new JSObject().put("uid", result.getUser().getUid())))
            .addOnFailureListener(error -> call.reject(error.getClass().getSimpleName()));
    }

    @PluginMethod public void signInWithGoogle(PluginCall call) {
        String clientId = call.getString("clientId", "");
        if (!clientId.matches("[A-Za-z0-9-]+\\.apps\\.googleusercontent\\.com")) {
            call.reject("Missing test Google OAuth client ID");
            return;
        }
        if (!invalidate()) { call.reject("Unable to invalidate the previous snapshot"); return; }
        GoogleSignInOptions options = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(clientId).requestEmail().build();
        startActivityForResult(call, GoogleSignIn.getClient(getActivity(), options).getSignInIntent(), "googleResult");
    }

    @ActivityCallback private void googleResult(PluginCall call, ActivityResult activity) {
        if (call == null) return;
        GoogleSignIn.getSignedInAccountFromIntent(activity.getData()).addOnCompleteListener(task -> {
            if (!task.isSuccessful()) {
                Exception error = task.getException();
                int code = error instanceof com.google.android.gms.common.api.ApiException
                    ? ((com.google.android.gms.common.api.ApiException) error).getStatusCode() : -1;
                call.reject("Google Sign-In result " + code);
                return;
            }
            String idToken = task.getResult().getIdToken();
            if (idToken == null) { call.reject("Google did not return an ID token"); return; }
            auth.signInWithCredential(GoogleAuthProvider.getCredential(idToken, null))
                .addOnSuccessListener(result -> call.resolve(new JSObject().put("uid", result.getUser().getUid()).put("idToken", idToken)))
                .addOnFailureListener(error -> call.reject(error.getClass().getSimpleName()));
        });
    }
    @PluginMethod public synchronized void signOut(PluginCall call) {
        boolean cleared = invalidate();
        auth.signOut();
        if (cleared) call.resolve();
        else call.reject("Could not invalidate the signed-out fixture snapshot");
    }

    private android.content.SharedPreferences snapshotControl() {
        return getContext().getSharedPreferences("backup-qa-snapshot-control", 0);
    }

    @android.webkit.JavascriptInterface
    public synchronized boolean invalidate() {
        synchronized (BackupTestWorker.CONTROL_LOCK) {
            android.content.SharedPreferences control = snapshotControl();
            long generation = control.getLong("generation", 0) + 1;
            return control.edit().putLong("generation", generation).remove("sealedUid").commit();
        }
    }

    @PluginMethod public synchronized void invalidateSnapshot(PluginCall call) {
        if (auth.getCurrentUser() == null) { call.reject("No native fixture session"); return; }
        if (!invalidate()) { call.reject("Could not durably invalidate fixture snapshot"); return; }
        call.resolve(new JSObject().put("generation", snapshotControl().getLong("generation", 0)));
    }

    @PluginMethod public synchronized void sealSnapshot(PluginCall call) {
        FirebaseUser user = auth.getCurrentUser();
        String uid = call.getString("uid", "");
        long generation = call.getData().optLong("generation", -1);
        long actionGeneration = call.getData().optLong("actionGeneration", -1);
        android.content.SharedPreferences control = snapshotControl();
        synchronized (OrganizerAlarms.class) {
            if (user == null || !uid.equals(user.getUid()) || generation < 1
                || generation != control.getLong("generation", 0)
                || actionGeneration != OrganizerAlarms.actionGeneration(getContext())
                || OrganizerAlarms.queuedActions(getContext(), uid).length() != 0) {
                call.reject("Fixture snapshot fence changed");
                return;
            }
            if (!control.edit().putString("sealedUid", uid).putLong("sealedGeneration", generation)
                .putLong("sealedActionGeneration", actionGeneration).commit()) {
                call.reject("Could not seal fixture snapshot");
                return;
            }
        }
        call.resolve();
    }

    @PluginMethod public synchronized void snapshotProof(PluginCall call) {
        FirebaseUser user = auth.getCurrentUser();
        android.content.SharedPreferences control = snapshotControl();
        long generation = control.getLong("generation", 0);
        synchronized (OrganizerAlarms.class) {
            long actionGeneration = OrganizerAlarms.actionGeneration(getContext());
            boolean valid = user != null && user.getUid().equals(control.getString("sealedUid", ""))
                && generation == control.getLong("sealedGeneration", -1)
                && actionGeneration == control.getLong("sealedActionGeneration", -1)
                && OrganizerAlarms.queuedActions(getContext(), user.getUid()).length() == 0;
            call.resolve(new JSObject().put("valid", valid).put("generation", generation).put("actionGeneration", actionGeneration));
        }
    }
    @PluginMethod public void probe(PluginCall call) {
        FirebaseUser user = auth.getCurrentUser();
        String uid = call.getString("uid", "");
        if (!uid.matches("[A-Za-z0-9_-]{1,128}")) {
            call.reject("Invalid fixture UID");
            return;
        }
        if (user == null) {
            call.resolve(new JSObject().put("authenticated", false));
            return;
        }
        user.getIdToken(false).addOnSuccessListener(token -> new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                URL url = new URL("http://127.0.0.1:9000/segodnya/v2/users/" + uid
                    + ".json?ns=" + PROJECT + "-default-rtdb&auth=" + token.getToken());
                connection = (HttpURLConnection) url.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(5000);
                call.resolve(new JSObject().put("authenticated", true).put("uid", user.getUid())
                    .put("status", connection.getResponseCode()));
            } catch (Exception error) {
                call.reject(error.getClass().getSimpleName());
            } finally {
                if (connection != null) connection.disconnect();
            }
        }).start()).addOnFailureListener(error -> call.reject(error.getClass().getSimpleName()));
    }
}
