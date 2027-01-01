package com.segodnya.app;

import java.util.concurrent.Semaphore;

final class BackupOperationLock {
    private static final Semaphore OPERATIONS = new Semaphore(1);

    private BackupOperationLock() {}

    static boolean tryAcquire() { return OPERATIONS.tryAcquire(); }

    static void release() { OPERATIONS.release(); }
}
