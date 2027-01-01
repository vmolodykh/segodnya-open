package com.segodnya.app;

import com.getcapacitor.BridgeActivity;
import androidx.activity.EdgeToEdge;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    private static int activeWebViews;

    static synchronized boolean isWebViewPresent() { return activeWebViews > 0; }

    private static synchronized void trackWebView(int change) { activeWebViews += change; }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        setTheme(R.style.AppTheme_NoActionBar);
        EdgeToEdge.enable(this);
        registerPlugin(AndroidUpdaterPlugin.class);
        registerPlugin(FocusTimerPlugin.class);
        registerPlugin(OrganizerNotificationsPlugin.class);
        registerPlugin(AppLockStorePlugin.class);
        registerPlugin(SyncDiagnosticsPlugin.class);
        registerPlugin(GoogleDriveAuthorizationPlugin.class);
        registerPlugin(BackupOperationPlugin.class);
        registerPlugin(BackupAccountPlugin.class);
        registerPlugin(BackupDirectoryPlugin.class);
        super.onCreate(savedInstanceState);
        trackWebView(1);
        if (getSupportActionBar() != null) getSupportActionBar().hide();
    }

    @Override public void onDestroy() {
        try { super.onDestroy(); }
        finally { trackWebView(-1); }
    }
}
