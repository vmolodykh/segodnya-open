package com.segodnya.app;

import android.app.Application;

public final class BackupTestApplication extends Application {
    @Override public void onCreate() {
        super.onCreate();
        BackupTestAuthPlugin.firebaseAuth(this);
    }
}
