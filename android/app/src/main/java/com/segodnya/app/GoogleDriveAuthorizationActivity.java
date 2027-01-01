package com.segodnya.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;

/** Transparent trampoline that returns Google's authorization activity result to Capacitor. */
public final class GoogleDriveAuthorizationActivity extends Activity {
    static final String EXTRA_PENDING_INTENT = "segodnya.googleDrive.authorizationPendingIntent";
    private static final int REQUEST_AUTHORIZATION = 7104;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState != null) return;
        PendingIntent pendingIntent = getPendingIntent();
        if (pendingIntent == null) {
            finishWithError();
            return;
        }
        try {
            startIntentSenderForResult(pendingIntent.getIntentSender(), REQUEST_AUTHORIZATION, null, 0, 0, 0);
        } catch (Exception error) {
            finishWithError();
        }
    }

    @SuppressWarnings("deprecation")
    private PendingIntent getPendingIntent() {
        if (Build.VERSION.SDK_INT >= 33) return getIntent().getParcelableExtra(EXTRA_PENDING_INTENT, PendingIntent.class);
        return getIntent().getParcelableExtra(EXTRA_PENDING_INTENT);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_AUTHORIZATION) return;
        setResult(resultCode, data);
        finish();
    }

    private void finishWithError() {
        setResult(Activity.RESULT_CANCELED);
        finish();
    }
}
